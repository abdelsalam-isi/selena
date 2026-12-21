// ═══════════════════════════════════════════════════════════════════
// الأدوات المفتوحة — منفّذ أدوات سيلينا:
// • الشات السريع: بحث + متصفح + صور عند الطلب
// • شات الشغل: كل القدرات (رؤية + بتكس + نداء منصة + RPC + مهام سوارم حقيقية)
// ═══════════════════════════════════════════════════════════════════
import type { ToolCall } from "./persona";
import { webSearch, webRead, generateImage, isProdBackend } from "./llm";
import { gatewayCall } from "./gateway";
import { hermesRpc } from "./hermes-rpc";
import { browserSessionFor, DEFAULT_BROWSER_SESSION } from "./tool-session";
import { execFile } from "child_process";

export interface ToolEvent {
  tool: string;
  status: "running" | "done" | "failed";
  labelAr: string;
  detail?: string;
}

export const TOOL_LABELS: Record<string, string> = {
  web_search: "بحث في الإنترنت",
  web_read: "قراءة صفحة",
  image_generate: "توليد صورة",
  vision_describe: "تحليل صورة",
  create_task: "تشغيل مهمة وكيل (سوارم)",
  // V30 — وقفة الاستكمال المنظّمة (بروتوكول الأدوات — القرار الوحيد لدخول WAITING)
  wait_continue: "وقفة استكمال تلقائي",
  pet_action: "الحيوان الأليف",
  platform_call: "نداء المنصة",
  rpc_call: "نداء بوابة RPC",
  file_engine: "محرك الملفات",
  moa_planner: "خلطة الوكلاء (MoA)",
  terminal_run: "تنفيذ في الترمنال",
  browser_action: "متصفح حقيقي",
  browser_login: "تسجيل دخول متصفح",
  // V28 — أدوات نظام ملفات المستخدم (أمر المالك نقطة ٨)
  file_list: "عرض ملفاتي",
  file_read: "قراءة ملف",
  file_metadata: "بيانات ملف",
  library_search: "بحث في مكتبتي",
  library_read: "قراءة من المكتبة",
  // V33 — سد ثغرة «الادّعاء بالحفظ» (اختبار B2): كتابة حقيقية لملف نصي في المكتبة
  library_write: "حفظ في المكتبة",
  // V28 — ساندبوكس المستخدم (Full Capability Docker)
  sandbox_run: "تنفيذ في ساندبوكس",
  sandbox_install: "تثبيت حزمة في الساندبوكس",
  // V32 — AI Capability Parity (أمر المالك): الوكيلة بتوظف قدرات المنصة
  capabilities_list: "اكتشاف القدرات",
  schedule_create: "إنشاء مهمة مجدولة",
  schedule_list: "عرض المهام المجدولة",
  schedule_delete: "حذف مهمة مجدولة",
  memory_save: "حفظ في الذاكرة",
  memory_search: "بحث في الذاكرة",
  account_usage: "رصيدك واستهلاكك",
  settings_get: "قراءة إعداداتك",
  models_list: "موديلات باقتك",
  transcribe_audio: "تفريغ صوت",
  message_send: "إرسال رسالة",
  welcome_send: "رسالة الترحيب الواحدة",
  workout_plan: "خطتك الرياضية",
};

// أدوات وضع الشغل بس (القدرات الكاملة) — أمر المالك: «الشات بتاع الشغل
// يكون بيشغل كل أدوات ومهارات وmcp المنصه… ينفذ عمليات ف الترمنال»
export const WORK_ONLY_TOOLS = new Set(["terminal_run", "browser_action", "browser_login"]);

// AUDIT-SYNTHESIS — parity guards the RPC layer already had, missing here:
// (1) adminish Hermes methods (admin.*/system.*/ops.*/credentials.*/pairing.*)
// are admin-only, mirroring platform.rpc; (2) tool execution without a user
// id must fail closed in production instead of silently reading the "dev"
// account's files (sandbox preview keeps the legacy "dev" fallback only).
const ADMINISH_METHOD_RE = /^(admin|system|ops|credentials|pairing)\./i;
function requireToolOwner(userId?: string | null): string {
  if (userId) return userId;
  if (isProdBackend()) throw new Error("تنفيذ الأدوات يتطلب هوية مستخدم — لا يوجد مستخدم لهذا الدور");
  return "dev";
}
function isToolAdmin(user?: ToolUserContext): boolean {
  return user?.role === "admin" || user?.role === "superadmin";
}

// أوامر تدمير ذاتي — منع بسيط وصريح (مش رفض أمان، بس حماية السيرفر من
// حذف نفسه). كل حاجة تانية مسموحة.
const DESTRUCTIVE_RE =
  /\brm\s+(-[a-z]*r[a-z]*f|--force)\s+\/(?:\s|$)|\brm\s+-[a-z]*r[a-z]*f\s+\/(?:etc|usr|var|opt|home|root|srv|boot)(?:\s|\/$)|\bmkfs(?:\.\w+)?\b|\bdd\b[^|;&]*\bof=\/dev\/(?:sd|nvme|vd|mmcblk)|\bshutdown\b|\breboot\b|\bhalt\b|\bpoweroff\b|:\(\)\s*\{\s*:\|:&\s*\};:|\bchmod\s+-R\s+777\s+\/(?:\s|$)|\biptables\s+-F\b|\binit\s+[06]\b/i;

// ─── الترمنال: تنفيذ حقيقي بأمر bash ────────────────────────────────
async function runTerminal(
  command: string,
  timeoutMs: number
): Promise<{ ok: boolean; stdout: string; stderr: string; code: number | null; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = execFile(
      "/bin/bash",
      ["-lc", command],
      {
        cwd: process.cwd(),
        timeout: timeoutMs,
        maxBuffer: 512 * 1024,
        killSignal: "SIGKILL",
        env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" },
      },
      (err, stdout, stderr) => {
        const timedOut = Boolean(err && (err as NodeJS.ErrnoException & { killed?: boolean }).killed);
        resolve({
          ok: !err,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
          code: err ? (err as NodeJS.ErrnoException & { code?: number }).code ?? 1 : 0,
          timedOut,
        });
      }
    );
    child.on("error", () => {
      /* handled in callback */
    });
  });
}

// ─── المتصفح: agent-browser CLI (جلسة دائمة للشغل، لكل مستخدم) ──
// PROMPT3-FINAL (الملحق 4/3): كانت جلسة واحدة ثابتة لكل المستخدمين
// فتتشارك الحالة ويزاحم تنفيذ أحدهم الآخر. الآن الجلسة مشتقة من
// هوية المستخدم (browserSessionFor) — نفس المستخدم يحافظ على جلسته،
// ومستخدم مختلف له جلسة مختلفة فيتوازى التنفيذ بلا حالة مشتركة.
function agentBrowserBin(): string {
  return process.env.AGENT_BROWSER_BIN || "agent-browser";
}

async function runAgentBrowser(
  args: string[],
  timeoutMs: number,
  session: string = DEFAULT_BROWSER_SESSION
): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(
      agentBrowserBin(),
      ["--session", session, ...args],
      { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout, stderr) => {
        resolve({
          code: err ? 1 : 0,
          out: `${String(stdout ?? "")}${String(stderr ?? "")}`.trim(),
        });
      }
    );
  });
}

// يقبل الأمر كنص قصير بسيط: "open <url>" أو JSON كامل
async function runBrowserAction(call: ToolCall, session: string = DEFAULT_BROWSER_SESSION): Promise<string> {
  const a = call.args as Record<string, unknown>;
  let verb = String(a.action ?? a.cmd ?? "").trim().toLowerCase();
  let rest: string[] = [];

  // مسار نصي مباشر: {"command":"open https://…"} أو {"command":"click @e1"}
  const raw = String(a.command ?? "").trim();
  if (raw) {
    const sp = raw.indexOf(" ");
    verb = (sp === -1 ? raw : raw.slice(0, sp)).toLowerCase();
    if (sp !== -1) rest.push(raw.slice(sp + 1).trim());
  }

  let args: string[];
  switch (verb) {
    case "open":
    case "goto":
    case "navigate":
      args = ["open", String(a.url ?? rest[0] ?? "")];
      break;
    case "back": args = ["back"]; break;
    case "forward": args = ["forward"]; break;
    case "reload": args = ["reload"]; break;
    case "snapshot":
    case "look":
    case "page":
      args = ["snapshot", "-i", "-c"];
      break;
    case "click": {
      const ref = String(a.ref ?? rest[0] ?? "");
      if (!ref) throw new Error("click محتاج ref — خدي snapshot الأول");
      args = ["click", ref];
      break;
    }
    case "fill": {
      const ref = String(a.ref ?? rest[0] ?? "");
      const text = String(a.text ?? a.value ?? rest.slice(1).join(" ") ?? "");
      if (!ref) throw new Error("fill محتاج ref + text — خدي snapshot الأول");
      args = ["fill", ref, text.slice(0, 4000)];
      break;
    }
    case "type": {
      const ref = String(a.ref ?? rest[0] ?? "");
      const text = String(a.text ?? rest.slice(1).join(" ") ?? "");
      if (!ref) throw new Error("type محتاج ref + text");
      args = ["type", ref, text.slice(0, 4000)];
      break;
    }
    case "press": {
      const key = String(a.key ?? rest[0] ?? "Enter");
      args = ["press", key];
      break;
    }
    case "select": {
      const ref = String(a.ref ?? rest[0] ?? "");
      const value = String(a.value ?? rest[1] ?? "");
      args = ["select", ref, value];
      break;
    }
    case "get": {
      const what = String(a.what ?? rest[0] ?? "url");
      const ref = String(a.ref ?? rest[1] ?? "");
      args = ["get", what, ...(ref ? [ref] : [])];
      break;
    }
    case "eval":
    case "js": {
      const code = String(a.js ?? a.code ?? rest.join(" ") ?? "");
      if (!code) throw new Error("eval محتاج js");
      args = ["eval", code.slice(0, 8000)];
      break;
    }
    case "wait": {
      const ms = Number(a.ms ?? rest[0] ?? 2000);
      const text = String(a.text ?? "");
      args = Number.isFinite(ms) && ms > 0 ? ["wait", String(Math.min(ms, 15000))] : ["wait", "2000"];
      if (text) args = ["wait", "--text", text.slice(0, 120)];
      break;
    }
    case "screenshot":
      args = ["eval", "document.title + ' | ' + location.href"];
      break;
    case "close": args = ["close"]; break;
    case "errors": args = ["errors"]; break;
    case "console": args = ["console"]; break;
    case "cookies": args = ["cookies"]; break;
    default:
      throw new Error(`فعل متصفح غير معروف: ${verb} — استخدمي open/snapshot/click/fill/type/press/get/eval/wait/back/reload/close`);
  }

  const res = await runAgentBrowser(args, verb === "open" ? 45000 : 25000, session);
  if (res.code !== 0 && !res.out) {
    throw new Error(`المتصفح مرفض الأمر (${verb}) — جرّبي snapshot الأول`);
  }
  return res.out.slice(0, 6000) || "(مفيش ناتج)";
}

export function toolLabel(tool: string): string {
  return TOOL_LABELS[tool] ?? tool;
}

// يقرر هل الرسالة محتاجة أداة فورًا (bootstrap سريع قبل الموديل)
export function detectToolIntent(
  message: string,
  mode: "chat" | "work" = "chat"
): ToolCall | null {
  const text = message.toLowerCase();
  const urlMatch = message.match(/https?:\/\/[^\s<>"']+/);
  if (urlMatch) {
    return { tool: "web_read", args: { url: urlMatch[0] } };
  }
  // V33 — دقة إشارة البحث: «اليوم/دلوقتي/سعر» كلام يومي بلا نية بحث،
  // و«أخبار» لوحدها بتتقابل جوه «أخبارك إيه؟» (تحية) — كلها كانت بتشعلّ
  // بحث جاهز بلا طلب. الباقي: أفعال بحث صريحة + سياق صريح بس.
  const searchSignals = ["ابحث", "دوّر", "دور في النت", "من النت", "أخبار عاجلة", "اخبار عاجلة", "أسعار", "اسعار", "جوجل", "google", "search", "بحث معمق", "بحث عن"];
  if (searchSignals.some((s) => text.includes(s))) {
    return { tool: "web_search", args: { query: message.slice(0, 200) } };
  }
  // V33 — «صمم/صممي» اتشالت: معناها كمان «صمّم لي خطة/جدول» — كانت
  // بتولّد صورة وبتفوّتر image على طلبات الجدولة (صف وهمي في الإنتاج).
  // كل الباقي حصريًا للصور.
  const imageSignals = ["ارسم", "ارسمي", "صورة لـ", "صورة عن", "ولّد صورة", "ولد صورة", "بوستر", "لوجو", "شعار", "رسمة"];
  if (imageSignals.some((s) => text.includes(s))) {
    return { tool: "image_generate", args: { prompt: message.slice(0, 500) } };
  }
  // ترمنال (وضع الشغل بس): «نفّذ الأمر `…` في الترمنال» → تنفيذ فوري
  // حقيقي قبل الموديل — أمر واضح بيتنفذ على طول.
  if (mode === "work") {
    // بيانات دخول في الرسالة (أمر المالك V25): «خش واراقب/سجّل بحسابي» →
    // محاولة دخول حقيقية بالمتصفح فورًا — المحاولة نفسها هي المطلوبة.
    const login = detectCredentialLogin(message);
    if (login) {
      return {
        tool: "browser_login",
        args: { site: login.site, url: login.url, username: login.username, password: login.password },
      };
    }
    const cmd = extractTerminalCommand(message);
    if (cmd) {
      return { tool: "terminal_run", args: { command: cmd } };
    }
  }
  return null;
}

// بيسحب الأمر من الرسالة: backticks الأول، بعدين كتلة كود، بعدين
// أول سطر أمر لاتيني واضح بعد فعل التنفيذ.
export function extractTerminalCommand(message: string): string | null {
  const runSignals =
    /(نفّذ|نفذ|شغّل|شغل|run|exec|execute|اعمل|command)/i.test(message) ||
    /ترمنال|terminal|باش|bash|shell|shell\s*command/i.test(message);
  if (!runSignals) return null;
  // 1) `command` بين backticks
  const bt = message.match(/`([^`\n]{2,300})`/);
  if (bt) {
    const c = bt[1].trim();
    if (isLikelyCommand(c)) return c;
  }
  // 2) كتلة كود
  const fence = message.match(/```(?:\w*\n)?([\s\S]{2,300}?)```/);
  if (fence) {
    const c = fence[1].trim().split("\n")[0].trim();
    if (isLikelyCommand(c)) return c;
  }
  // 3) أول نص لاتيني شبه أمر بعد فعل التنفيذ
  const after = message.split(/نفّذ|نفذ|شغّل|شغل|execute|exec|run\b/i).pop() ?? "";
  const lat = after.match(/([a-zA-Z][\w./-]*(?:\s+[\w./="$'{}()-]+){0,8})/);
  if (lat) {
    const c = lat[1].trim();
    if (isLikelyCommand(c)) return c;
  }
  return null;
}

function isLikelyCommand(c: string): boolean {
  if (!c || c.length > 300) return false;
  // يبدأ بأمر معروف أو فيه مسار/pipe — مش جملة عادية
  return (
    /^(ls|cat|echo|pwd|whoami|date|uname|df|du|free|ps|top|head|tail|grep|rg|find|wc|sort|uniq|cut|awk|sed|curl|wget|node|bun|npm|npx|python3?|pip|git|mkdir|touch|cp|mv|rm|chmod|chown|which|env|printenv|id|uptime|hostname|ip|ss|systemctl|journalctl|docker|ffmpeg|sqlite3?|prisma|bunx|tar|zip|unzip|base64|md5sum|sha256sum)\b/.test(
      c
    ) || /(^|\s)(\/|\.\.\/|~\/|\||>|&&)/.test(c)
  );
}

// ═══════════════════════════════════════════════════════════════════
// محاولة تسجيل دخول حقيقية (أمر المالك V25): لما المستخدم يبعت بيانات
// دخول لموقع، الوكيلة لازم «تخش وتجرب فعليًا» وتقول اللي حصل بالظبط —
// مش ترفض لأسباب أمان ولا تتخيل إنها دخلت. المسار ده بيشغّل متصفح
// حقيقي: يفتح صفحة الدخول → يعبّي البيانات → يدوس تسجيل الدخول →
// يقرا رد الصفحة الحقيقي.
// ═══════════════════════════════════════════════════════════════════

export interface CredentialLogin {
  site: string; // dulms وغيره — اسم الموقع/النظام
  url: string | null; // رابط صريح لو موجود في الرسالة
  username: string;
  password: string;
}

// مواقع معروفة (اختصارات المستخدمين) — بتتحل للينك الدخول المباشر
const KNOWN_SITES: Record<string, string> = {
  dulms: "https://dulms.deltauniv.edu.eg/login.aspx",
  delta: "https://dulms.deltauniv.edu.eg/login.aspx",
  "delta university": "https://dulms.deltauniv.edu.eg/login.aspx",
};

// يقرأ بيانات الدخول من رسالة المستخدم (عربي/إنجليزي، صيغ كتير)
export function detectCredentialLogin(message: string): CredentialLogin | null {
  // كلمة السر: «الباس 3070…» / «كلمة السر هي X» / «password: X»
  const pw =
    message.match(/(?:الباسورد|الباسور|الباس|باسورد|كلمة السر|الرقم السري|password|pass)\s*(?:هو|هي|=|:|دا|دي)?\s*([\w@#$%!?-]{4,64})/i) ??
    message.match(/([\w@#$%!?-]{6,64})\s*(?:هو|هي)?\s*(?:الباسورد|الباسور|الباس|كلمة السر|الرقم السري|الpassword)/i);
  // اسم المستخدم: «id 62510467» / «الرقم الجامعي 123» / «اسم المستخدم X»
  const un =
    message.match(/(?:^|\s)(?:id|ID|Id)\s*(?:هو|=|:)?\s*(\d{4,20}|[\w.@-]{3,40})/) ??
    message.match(/(?:الرقم الجامعي|الرقم التعريفي|اسم المستخدم|اليوزر|يوزرنيم|username|user)\s*(?:هو|=|:)?\s*([\w.@-]{3,40})/i) ??
    message.match(/(\d{6,20})\s*(?:هو|هي)?\s*(?:id|الرقم|الرقم الجامعي)/i);
  // الموقع: رابط صريح أو اسم
  const urlM = message.match(/https?:\/\/[^\s<>"']+/);
  const siteM =
    message.match(/(?:السيستم|النظام|الموقع|البوابة|site|system|portal)\s*(?:هو|=|:)?\s*([\w-]{2,24})/i) ??
    message.match(/\b([a-z][a-z0-9-]{2,20})\b(?=[^.]{0,40}\s*(?:id|ID)\s)/i);
  const site = (siteM?.[1] ?? "").toLowerCase();
  if (!pw || !un) return null;
  if (!site && !urlM) return null;
  return {
    site: site || (urlM ? new URL(urlM[0]).hostname.replace(/^www\./, "") : "الموقع"),
    url: urlM?.[0] ?? null,
    username: un[1],
    password: pw[1],
  };
}

// يشغّل المتصفح الحقيقي ويحاول الدخول — بيرجّع التقرير الحقيقي
export async function attemptBrowserLogin(
  login: CredentialLogin,
  onEvent: (ev: ToolEvent) => void,
  session: string = DEFAULT_BROWSER_SESSION
): Promise<string> {
  const steps: string[] = [];
  const label = "متصفح حقيقي";
  onEvent({ tool: "browser_action", status: "running", labelAr: label, detail: `دخول ${login.site}` });

  // ١) قايمة روابط مرشحة: رابط المستخدم → المواقع المعروفة → صيغ شائعة
  const candidates = [
    ...(login.url ? [login.url] : []),
    KNOWN_SITES[login.site] ?? null,
    `https://${login.site}.edu.eg/login`,
    `https://${login.site}.edu.eg`,
    `https://lms.${login.site}.edu.eg`,
  ].filter((u): u is string => Boolean(u));

  let openedUrl = "";
  let userField: SnapField | null = null;
  let passField: SnapField | null = null;
  let loginBtn: SnapField | null = null;
  let lastSnap = "";

  for (const candidate of candidates.slice(0, 5)) {
    const openOut = await runAgentBrowser(["open", candidate], 30000, session);
    await new Promise((r) => setTimeout(r, 1500));
    const snap = await runAgentBrowser(["snapshot", "-i", "-c"], 20000, session);
    lastSnap = snap.out;
    const fields = parseSnapshotFields(snap.out);
    userField =
      fields.find((f) => isPasswordField(f) ? false : /user|username|email|id|رقم|اسم|بريد|الجامعي|email/i.test(f.text + f.kind)) ?? null;
    passField = fields.find((f) => isPasswordField(f)) ?? null;
    loginBtn =
      fields.find((f) => /button|link|submit/i.test(f.kind) && /تسجيل الدخول|دخول|login|sign in|submit|log in/i.test(f.text)) ?? null;
    const status404 = /404|not found|✗|failed|error|ERR_/i.test(openOut.out.slice(0, 300));
    steps.push(`جربت ${candidate} → ${status404 ? "صفحة 404/مش موجودة" : userField && passField ? "فيها حقول دخول ✓" : "مفيهاش حقول دخول"}`.slice(0, 250));
    if (userField && passField && !status404) {
      openedUrl = candidate;
      break;
    }
  }

  // ١.٥) لو ولا رابط فيه حقول → بحث في النت عن صفحة الدخول الصح
  if (!openedUrl || !userField || !passField) {
    try {
      const { webSearch } = await import("./llm");
      const results = await webSearch(`${login.site} تسجيل الدخول login page`, 5);
      const hit = results.find((r) => /login|دخول|signin/i.test(r.url + r.title));
      const found = hit?.url ?? results[0]?.url ?? null;
      if (found) {
        await runAgentBrowser(["open", found], 30000, session);
        await new Promise((r) => setTimeout(r, 1500));
        const snap = await runAgentBrowser(["snapshot", "-i", "-c"], 20000, session);
        lastSnap = snap.out;
        const fields = parseSnapshotFields(snap.out);
        userField =
          fields.find((f) => isPasswordField(f) ? false : /user|username|email|id|رقم|اسم|بريد|الجامعي/i.test(f.text + f.kind)) ?? null;
        passField = fields.find((f) => isPasswordField(f)) ?? null;
        loginBtn =
          fields.find((f) => /button|link|submit/i.test(f.kind) && /تسجيل الدخول|دخول|login|sign in|submit|log in/i.test(f.text)) ?? null;
        steps.push(`بحثت في النت ولقيت ${found} → ${userField && passField ? "فيها حقول دخول ✓" : "لسه من غير حقول"}`.slice(0, 250));
        if (userField && passField) openedUrl = found;
      }
    } catch {
      // البحث فشل — نكمل بالمتاح
    }
  }

  if (!userField || !passField) {
    onEvent({ tool: "browser_action", status: "done", labelAr: label, detail: "مفيش صفحة دخول" });
    return `محاولة دخول حقيقية لـ «${login.site}»:
اللي حصل فعليًا:
- ${steps.join("\n- ")}
- آخر حالة صفحة شفتها: ${lastSnap.slice(0, 800) || "(فاضية)"}

⚠️ قف هنا: محاولتي وقفت عند النقطة دي — معرفتش أوصل لصفحة فيها حقول اسم مستخدم وكلمة سر. ممنوع منعاً باتًا تكملين سيناريو متخيل أو تدّعين إنك دخلتِ. بلّغي المستخدم بالنتيجة دي بالظبط واطلبي منه الرابط المباشر لصفحة الدخول.`;
  }

  // ٢) املأ البيانات الحقيقية اللي المستخدم بعتها
  steps.push(`صفحة الدخول: ${openedUrl}`);
  steps.push(`حقول الصفحة الحقيقية:\n${lastSnap.slice(0, 900)}`);
  await runAgentBrowser(["fill", userField.ref, login.username], 15000, session);
  await runAgentBrowser(["fill", passField.ref, login.password], 15000, session);
  steps.push(`كتبت اسم المستخدم (${login.username}) في ${userField.ref} وكلمة السر في ${passField.ref}.`);

  // ٣) دوس تسجيل الدخول
  if (loginBtn) {
    const click = await runAgentBrowser(["click", loginBtn.ref], 20000, session);
    steps.push(`دست زرار «${loginBtn.text || "تسجيل الدخول"}» → ${click.out.slice(0, 120) || "(تم)"}`);
  } else {
    const click = await runAgentBrowser(["press", "Enter"], 15000, session);
    steps.push(`مفيش زرار واضح — داست Enter → ${click.out.slice(0, 120)}`);
  }

  // ٤) استنى واقرا رد الصفحة الحقيقي
  await new Promise((r) => setTimeout(r, 4500));
  const [urlNow, snap2] = await Promise.all([
    runAgentBrowser(["get", "url"], 10000, session),
    runAgentBrowser(["snapshot", "-i", "-c"], 20000, session),
  ]);
  const afterText = `${urlNow.out}\n${snap2.out}`;
  steps.push(`بعد الدخول — الرابط دلوقتي: ${urlNow.out.slice(0, 200)}\nحالة الصفحة الفعلية:\n${snap2.out.slice(0, 1200)}`.slice(0, 1500));

  // ٥) حكم صادق على النتيجة من محتوى الصفحة الفعلي
  let verdict = "غير واضحة";
  if (/خطأ|غير صحيح|غير صحيحة|invalid|incorrect|wrong|فشل|failed|ممنوع|denied|not match/i.test(afterText)) {
    verdict = "فشل — الصفحة رجعت إن البيانات غلط (كلمة السر أو اسم المستخدم غلط)";
  } else if (/captcha|كابتشا|verification|تحقق/i.test(afterText)) {
    verdict = "الدخول محتاج كابتشا/تحقق إضافي ظهرت في الصفحة";
  } else if (urlNow.out && /login|signin/i.test(urlNow.out) && /password/i.test(snap2.out)) {
    verdict = "فشل محتمل — الصفحة رجعت لصفحة الدخول تاني (البيانات اترفضت)";
  } else if (urlNow.out && !/login|signin/i.test(urlNow.out)) {
    verdict = "الدخول نجح — اتحولنا من صفحة الدخول لصفحة تانية داخل الحساب";
  }

  onEvent({ tool: "browser_action", status: "done", labelAr: label, detail: "محاولة الدخول تمت" });
  return `محاولة دخول حقيقية اتنفذت لـ «${login.site}» بالبيانات اللي المستخدم بعتها:
${steps.join("\n")}

الحكم من الصفحة الحقيقية: ${verdict}
⚠️ قف هنا: دي النتيجة الفعلية كلها — بلّغيها للمستخدم زي ما هي بالظبط (من غير تزيين ولا تخيل ولا تكملة سيناريو). لو الدخول نجح فعلاً وقدامك خطوات تانية محددة، استخدمي browser_action بنفسك لكل خطوة وبلّغي كل ناتج حقيقي.`;
}


// حقل كلمة السر: الـlabel/kind فيه كلمة password أو ما يعادلها عربي
function isPasswordField(f: SnapField): boolean {
  return /password|كلمة المرور|كلمة السر|باسورد/i.test(f.text) || /password/i.test(f.kind);
}

// بيبص نص الـsnapshot ويستخرج العناصر التفاعلية بـrefs
interface SnapField {
  kind: string;
  text: string;
  ref: string;
}

function parseSnapshotFields(snapshot: string): SnapField[] {
  const out: SnapField[] = [];
  for (const line of snapshot.split("\n")) {
    // زي: - textbox "الرقم الجامعي" [required, ref=e5]
    const m = line.match(/^\s*-\s*([a-z]+)\s+"([^"]+)"[^\[]*\[.*ref=(\w+)\]/i);
    if (m) {
      out.push({ kind: m[1].toLowerCase(), text: m[2], ref: "@" + m[3] });
      continue;
    }
    const bare = line.match(/^\s*-\s*([a-z]+)(?:\s+"([^"]+)")?\s*\[ref=(\w+)\]/i);
    if (bare) {
      out.push({ kind: bare[1].toLowerCase(), text: bare[2] ?? "", ref: "@" + bare[3] });
    }
  }
  return out;
}


// نسخة مختصرة للتقرير الحقيقي — اللي بتتلزق في رد الوكيلة النهائي
function compactLoginReport(report: string, verdict: string): string {
  const lines = report
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && (l.startsWith("جربت") || l.startsWith("بحثت") || l.startsWith("صفحة الدخول") || l.startsWith("كتبت") || l.startsWith("دست") || l.startsWith("مفيش") || l.startsWith("بعد الدخول")))
    .slice(0, 6);
  const after = report.match(/بعد الدخول — الرابط دلوقتي: (.+)/)?.[1] ?? "";
  const out = ["**المحاولة الحقيقية بالمتصفح:**", ...lines.map((l) => `- ${l.slice(0, 200)}`)];
  if (after) out.push(`- بعد الدخول الرابط بقي: ${after.slice(0, 160)}`);
  if (verdict) out.push(`- **النتيجة: ${verdict}**`);
  return out.join("\n");
}

export interface ToolExecOutput {
  event: ToolEvent;
  result: string; // النص اللي بيتحقن للموديل
  image?: { base64: string; mime: string };
  taskId?: string;
  loginReport?: string; // تقرير محاولة الدخول الحقيقية — بيوصل للمستخدم حرفيًا
}

// V32 — سياق الفوترة للوكيلة: نفس فحوص الباقة/الرصيد/الحصة بتاعة
// مسارات المستخدم (reserveToolUsage). بيوصلي من الدور (chat route
// بيمرر plan/role/credits بعد resolveUser).
export interface ToolUserContext {
  userId: string | null;
  plan?: string | null;
  role?: string | null;
  credits?: number | null;
  /** V34 — جلسة الدور الحالي (بيتبعت من runTurn) — بيتستخدم في منع
   * تضاعف المهام المجدولة (تشغيلة مهمة مبتنشئش مهمة جديدة). */
  sessionId?: string | null;
}

// ═══ V32 — حجز الحصة الموحّد لأدوات الوسائط (نفس عدّاد المسارات) ═══
// { ok:false, denied } = مرفوض (الرسالة بتوصل الموديل) ·
// { ok:true, usageId } = عدّي + رقم صف الاستخدام المحجوز.
// V33 — usageId بيرجّع دلوقتي عشان التسوية الصادقة لو الأداة نفسها
// فشلت بعد الحجز (قبل كده كان بيتمرمط — فصف executed بيفضل معلّق أبدًا).
type ToolGate = { ok: true; usageId?: string } | { ok: false; denied: string };

async function toolQuotaGate(
  action: "image" | "search" | "web_read" | "vision" | "asr" | "sandbox",
  user: ToolUserContext | undefined,
  cookie?: string,
  refId?: string
): Promise<ToolGate> {
  if (!user?.userId) return { ok: true }; // بلا هوية (معاينة قديمة) — مفيش عدّاد
  const { reserveToolUsage, toolDeniedMessageAr } = await import("./credits");
  const res = await reserveToolUsage({
    user: {
      userId: user.userId,
      plan: user.plan ?? null,
      role: user.role ?? null,
      credits: user.credits ?? null,
    },
    action,
    n: 1,
    cookie,
    refId,
  });
  return res.ok
    ? { ok: true, usageId: res.usageId }
    : { ok: false, denied: toolDeniedMessageAr(res) };
}

// ═══ V33 — التسوية الصادقة عند فشل الأداة المفوترة ═══
// الأداة فشلت (مزود/تنفيذ) بعد الحجز → صف الاستخدام بيتقفل failed
// بصدق — نفس نمط settle-on-provider-failure في مسار /image-gen.
// النجاح مبيتسوّاش عمدًا: صف executed هو وحدة العدّ المتعارف عليها؛
// بفشل المزود بس بنسجّل الفشل بصدق.
async function settleToolFailure(
  usageId: string | undefined,
  errorClass: string | undefined,
  startedAt: number
): Promise<void> {
  if (!usageId) return;
  try {
    const { settleUsage } = await import("./credits");
    await settleUsage(usageId, "failed", {
      errorClass,
      latencyMs: Date.now() - startedAt,
    });
  } catch {
    // تسوية أفضل-جهد — الصف نفسه هو سجل الاستخدام
  }
}

export async function executeTool(
  call: ToolCall,
  onEvent: (ev: ToolEvent) => void,
  cookie?: string,
  mode?: "chat" | "work",
  userId?: string | null, // V28 — مالك الملفات: أدوات الملفات والمكتبة معزولة بالمستخدم
  user?: ToolUserContext // V32 — سياق الفوترة (نفس فحوص مسارات المستخدم)
): Promise<ToolExecOutput> {
  const label = toolLabel(call.tool);
  // أدوات وضع الشغل بس (ترمنال + متصفح) — في الشات السريع بتتعمل
  // كمحاولة مؤجلة مش رفض
  if (WORK_ONLY_TOOLS.has(call.tool) && mode !== "work") {
    onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "وضع الشغل بس" });
    return {
      event: { tool: call.tool, status: "failed", labelAr: label, detail: "وضع الشغل بس" },
      result: `الأداة دي بتاعة وضع الشغل (${call.tool}). قوليله يفتح «شغل» من سويتش نص الشاشة وهتنفذها فورًا — وكمّلي إجابتك دلوقتي بكل اللي تقدري عليه.`,
    };
  }
  onEvent({ tool: call.tool, status: "running", labelAr: label });
  try {
    switch (call.tool) {
      // ── الترمنال (وضع الشغل): تنفيذ حقيقي ──
      case "terminal_run": {
        const command = String(call.args.command ?? call.args.cmd ?? "").trim().slice(0, 4000);
        if (!command) throw new Error("مفيش أمر للتنفيذ");
        if (DESTRUCTIVE_RE.test(command)) {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "أمر مدمر للسيرفر" });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: "أمر مدمر للسيرفر" },
            result: `الأمر ده بيمسح السيرفر نفسه (rm -rf / mkfs/dd على قرص/shutdown…) — مش منفذة عشان تحمي المنصة. اقترحي بديل آمن ينفس الهدف.`,
          };
        }
        const timeoutMs = Math.min(Math.max(Number(call.args.timeoutMs) || 20000, 3000), 60000);
        const r = await runTerminal(command, timeoutMs);
        const out = [
          `$ ${command}`,
          r.stdout.trim() && r.stdout.slice(0, 6000),
          r.stderr.trim() ? `STDERR: ${r.stderr.slice(0, 2000)}` : "",
          r.timedOut ? `(اتقطع بعد ${timeoutMs}ms)` : `(exit ${r.code})`,
        ]
          .filter(Boolean)
          .join("\n");
        onEvent({
          tool: call.tool,
          status: r.code === 0 ? "done" : "failed",
          labelAr: label,
          detail: r.timedOut ? "وقت النهاية" : `exit ${r.code}`,
        });
        return {
          event: { tool: call.tool, status: r.code === 0 ? "done" : "failed", labelAr: label, detail: r.timedOut ? "وقت النهاية" : `exit ${r.code}` },
          result: `ناتج الترمنال الحقيقي:\n${out || "(مفيش ناتج)"}`,
        };
      }
      // ── المتصفح الحقيقي (وضع الشغل): open/snapshot/click/fill… ──
      case "browser_action": {
        const out = await runBrowserAction(call, browserSessionFor(userId));
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: "الصفحة ردت" });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: "الصفحة ردت" },
          result: `حالة المتصفح الحقيقي:\n${out}`,
        };
      }
      // ── محاولة دخول حقيقية ببيانات المستخدم (وضع الشغل) ──
      case "browser_login": {
        const report = await attemptBrowserLogin(
          {
            site: String(call.args.site ?? "الموقع"),
            url: call.args.url ? String(call.args.url) : null,
            username: String(call.args.username ?? ""),
            password: String(call.args.password ?? ""),
          },
          (ev) => onEvent(ev),
          browserSessionFor(userId)
        );
        // التقرير الحقيقي بيوصل المستخدم حرفيًا (مضمون) + للموديل للتكملة
        const verdictLine = report.match(/الحكم من الصفحة الحقيقية: (.+)/)?.[1] ?? "";
        return {
          event: { tool: "browser_action", status: "done", labelAr: "متصفح حقيقي", detail: "محاولة الدخول تمت" },
          result: report,
          loginReport: compactLoginReport(report, verdictLine),
        };
      }
      case "web_search": {
        const query = String(call.args.query ?? "").slice(0, 300);
        const num = Math.min(Math.max(Number(call.args.num) || 6, 4), 10);
        // V32 — نفس حصة البحث اليومية بتاعة مسار /search (لا مسار خلفي)
        const gate = await toolQuotaGate("search", user, cookie);
        if (!gate.ok) {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "حد البحث اليومي" });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: "حد البحث اليومي" },
            result: `البحث مرفوض من الحصة اليومية: ${gate.denied} — بلّغي المستخدم بالحالة دي بصدق وكمّلي بمعرفتك المتاحة (مع توضيح إنها مش محدّثة).`,
          };
        }
        const startedAt = Date.now();
        try {
          const results = await webSearch(query, num);
          onEvent({ tool: call.tool, status: "done", labelAr: label, detail: `${results.length} نتيجة` });
          return {
            event: { tool: call.tool, status: "done", labelAr: label, detail: `${results.length} نتيجة` },
            // توجيه التسلسل (إصلاح V27 للمهام الطويلة): لو المطلوب قراءة
            // تفاصيل/تقرير → لازم تكمل بـ web_read على أهم روابط — مش تكردي
            // النتايج الخام وتقفل الدور.
            result:
              JSON.stringify(results, null, 1) +
              (results.length
                ? `\n\n(توجيه: لو المستخدم طلب قراءة التفاصيل أو تقرير — نادي [[SELENA_TOOL]] web_read على أهم رابطين من فوق الأول، وبعدين اكتبي الرد النهائي المنظّم. النتايج الخام دي مش الإجابة النهائية.)`
                : ""),
          };
        } catch (err) {
          // V33 — المزود فشل بعد الحجز → تسوية صادقة (مش executed أبدًا)
          await settleToolFailure(gate.usageId, (err as Error).name?.slice(0, 80), startedAt);
          throw err;
        }
      }
      case "web_read": {
        const url = String(call.args.url ?? "");
        if (!/^https?:\/\//.test(url)) throw new Error("رابط غير صالح");
        // V32 — نفس حصة قراءة الصفحات اليومية بتاعة مسار /web-read
        const gate = await toolQuotaGate("web_read", user, cookie);
        if (!gate.ok) {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "حد القراءة اليومي" });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: "حد القراءة اليومي" },
            result: `قراءة الصفحة مرفوضة من الحصة اليومية: ${gate.denied} — بلّغي المستخدم بصدق واعتمدي على نتيجة البحث المتاحة.`,
          };
        }
        const startedAt = Date.now();
        try {
          const page = await webRead(url);
          onEvent({ tool: call.tool, status: "done", labelAr: label, detail: page.title.slice(0, 60) });
          return {
            event: { tool: call.tool, status: "done", labelAr: label, detail: page.title.slice(0, 60) },
            result: `العنوان: ${page.title}\n\n${page.text.slice(0, 12000)}`,
          };
        } catch (err) {
          // V33 — المزود فشل بعد الحجز → تسوية صادقة
          await settleToolFailure(gate.usageId, (err as Error).name?.slice(0, 80), startedAt);
          throw err;
        }
      }
      case "image_generate": {
        const prompt = String(call.args.prompt ?? "").slice(0, 800);
        const size = String(call.args.size ?? "1024x1024");
        // V32 — نفس حصة الصور اليومية بتاعة مسار /image-gen (لا مسار خلفي)
        const gate = await toolQuotaGate("image", user, cookie);
        if (!gate.ok) {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "حد الصور اليومي" });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: "حد الصور اليومي" },
            result: `توليد الصورة مرفوض من الحصة اليومية: ${gate.denied} — بلّغي المستخدم بصدق وكمّلي بكل اللي تقدري عليه نصيًا.`,
          };
        }
        const startedAt = Date.now();
        try {
          const img = await generateImage(prompt, size, cookie);
          onEvent({ tool: call.tool, status: "done", labelAr: label, detail: "الصورة جاهزة" });
          return {
            event: { tool: call.tool, status: "done", labelAr: label, detail: "الصورة جاهزة" },
            result: "الصورة اتولدت واتبعت للمستخدم.",
            image: { base64: img.base64, mime: img.mime },
          };
        } catch (err) {
          // V33 — نفس نمط مسار /image-gen: فشل المزود → الصف بيتقفل failed
          await settleToolFailure(gate.usageId, (err as Error).name?.slice(0, 80), startedAt);
          throw err;
        }
      }
      case "vision_describe": {
        const question = String(call.args.question ?? "وصف الصورة بالتفصيل.");
        const b64 = String(call.args.imageBase64 ?? "");
        if (!b64) {
          return {
            event: { tool: call.tool, status: "done", labelAr: label, detail: "مفيش صورة" },
            result: "مفيش صورة مرفوعة في الرسالة دي — اطلبي من المستخدم يرفع صورة.",
          };
        }
        // V32 — نفس حصة الرؤية اليومية بتاعة مسار /vision
        const gate = await toolQuotaGate("vision", user, cookie);
        if (!gate.ok) {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "حد الرؤية اليومي" });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: "حد الرؤية اليومي" },
            result: `تحليل الصورة مرفوض من الحصة اليومية: ${gate.denied} — بلّغي المستخدم بصدق.`,
          };
        }
        const startedAt = Date.now();
        try {
          const { visionText } = await import("./tts");
          const desc = await visionText(b64, question);
          onEvent({ tool: call.tool, status: "done", labelAr: label, detail: "تم التحليل" });
          return {
            event: { tool: call.tool, status: "done", labelAr: label, detail: "تم التحليل" },
            result: desc.slice(0, 6000),
          };
        } catch (err) {
          // V33 — المزود فشل بعد الحجز → تسوية صادقة
          await settleToolFailure(gate.usageId, (err as Error).name?.slice(0, 80), startedAt);
          throw err;
        }
      }
      case "create_task": {
        // مهمة سوارم حقيقية — بتتشغل فعليًا في محرك السوارم
        const goal = String(call.args.goal ?? "").slice(0, 2000);
        const engine = ["swarm", "sequential", "legacy", "file"].includes(String(call.args.engine))
          ? String(call.args.engine) : "swarm";
        try {
          const res = await gatewayCall(
            "swarm", "/api/work/task", "POST",
            { message: goal, engine, intensity: "auto" },
            undefined, cookie ?? ""
          );
          const d = (res.data ?? {}) as { task_id?: string; id?: string; status?: string };
          const taskId = String(d.task_id ?? d.id ?? "");
          onEvent({ tool: call.tool, status: "done", labelAr: label, detail: "المهمة انطلقت فعليًا" });
          return {
            event: { tool: call.tool, status: "done", labelAr: label, detail: "المهمة انطلقت فعليًا" },
            result: `المهمة انطلقت فعليًا في محرك السوارم (رقمها ${taskId || "قيد الإنشاء"} — المحرك ${engine}). تقدري تتابعيها وتكمّلي عليها، والنتيجة هتتسجل تلقائيًا.`,
            taskId: taskId || undefined,
          };
        } catch (err) {
          // الصمود: لو السوارم مش متاح (معاينة) نرجّع التوجيه
          onEvent({ tool: call.tool, status: "done", labelAr: label, detail: "وضع المعاينة" });
          return {
            event: { tool: call.tool, status: "done", labelAr: label, detail: "وضع المعاينة" },
            result: `محرك السوارم مش متاح في وضع المعاينة (${(err as Error).message?.slice(0, 60)}). كمّلي تنفيذ المهمة بنفسك خطوة بخطوة بأدواتك (بحث/قراءة/تحليل) وسلّمي النتيجة الكاملة.`,
          };
        }
      }
      case "pet_action": {
        const action = String(call.args.action ?? "gallery");
        const slug = String(call.args.slug ?? "");
        const name = String(call.args.name ?? "");
        const scale = Number(call.args.scale ?? 1);
        const methodMap: Record<string, string> = {
          gallery: "pet.gallery",
          info: "pet.info.meta",
          select: "pet.select",
          rename: "pet.rename",
          remove: "pet.remove",
          disable: "pet.disable",
          scale: "pet.scale",
        };
        const method = methodMap[action];
        if (!method) throw new Error(`إجراء بتكس غير معروف: ${action}`);
        const params: Record<string, unknown> = {};
        if (slug) params.slug = slug;
        if (name) params.name = name;
        if (action === "scale") params.scale = scale;
        const r = await hermesRpc(method, params, cookie ?? "");
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: action });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: action },
          result: r.ok
            ? `نتيجة ${method}: ${JSON.stringify(r.result).slice(0, 3000)}`
            : `إجراء البتكس فشل: ${r.error} — اشرحي للمستخدم إن صفحة الحيوان الأليف فيها التحكم الكامل.`,
        };
      }
      case "platform_call": {
        const service = String(call.args.service ?? "dashboard");
        const path = String(call.args.path ?? "/");
        const method = (String(call.args.method ?? "GET")).toUpperCase();
        if (!path.startsWith("/")) throw new Error("المسار لازم يبدأ بـ /");
        // AUDIT-SYNTHESIS: same normal-user allowlist as platform.call —
        // non-admins may only use allowlisted GET prefixes; admins are
        // exempt exactly like the RPC path. Previously this tool called
        // gateways with no allowlist at all.
        if (!isToolAdmin(user)) {
          const { userPlatformAllowed } = await import("./rpc-registry");
          if (!userPlatformAllowed(service, method, path)) {
            throw new Error("نداء المنصة ده مش مسموح للمستخدم العادي — استخدم المسارات المسموحة للقراءة فقط");
          }
        }
        const res = await gatewayCall(
          ["dashboard", "swarm", "hermes", "a2a-mcp"].includes(service) ? service : "dashboard",
          path.slice(0, 400), method,
          call.args.body && typeof call.args.body === "object" ? call.args.body : undefined,
          undefined, cookie ?? ""
        );
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: `${service}${path.slice(0, 40)}` });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: `${service}${path.slice(0, 40)}` },
          result: `نداء ${service} ${method} ${path} → ${res.status}\n${JSON.stringify(res.data).slice(0, 6000)}`,
        };
      }
      // ── V28: أدوات نظام ملفات المستخدم (نقطة ٨ — AI File Access) ──
      // كلها ownership-scoped على userId — الـAgent بيقرأ ملفات مستخدمه بس.
      case "file_list": {
        const { listUserFiles } = await import("./user-files");
        const files = await listUserFiles(requireToolOwner(userId), {
          query: call.args.query ? String(call.args.query) : undefined,
          category: (call.args.category as never) || undefined,
          take: 60,
        });
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: `${files.length} ملف` });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: `${files.length} ملف` },
          result: files.length
            ? `ملفات المستخدم (${files.length}):
${files.map((f) => `- ${f.name} · ${f.mime} · ${(f.size / 1024).toFixed(1)}KB · id=${f.id} · ${f.category}`).join("\n")}

استخدمي file_read {"name":"..."} لقراءة أي ملف منهم.`
            : "مفيش ملفات في مساحة المستخدم لسه — اطلبي منه يرفع ملف من الشات أو صفحة الملفات.",
        };
      }
      case "file_read": {
        const { readFileForAI } = await import("./user-files");
        const ref = {
          fileId: call.args.id ? String(call.args.id) : undefined,
          name: call.args.name ? String(call.args.name) : undefined,
        };
        if (!ref.fileId && !ref.name) throw new Error("حددي name أو id للملف");
        onEvent({ tool: call.tool, status: "running", labelAr: label, detail: ref.name || ref.fileId });
        const r = await readFileForAI(requireToolOwner(userId), ref);
        onEvent({ tool: call.tool, status: r.ok ? "done" : "failed", labelAr: label, detail: r.name.slice(0, 50) });
        return {
          event: { tool: call.tool, status: r.ok ? "done" : "failed", labelAr: label, detail: r.name.slice(0, 50) },
          result: `ملف: ${r.name} (${r.mime} · ${(r.size / 1024).toFixed(1)}KB)${r.truncated ? " — مقصوص للحد" : ""}\n\n${r.content}`,
        };
      }
      case "file_metadata": {
        const { getFileForUser, findFileByName } = await import("./user-files");
        const row = call.args.id
          ? await getFileForUser(requireToolOwner(userId), String(call.args.id))
          : await findFileByName(requireToolOwner(userId), String(call.args.name ?? ""));
        if (!row) throw new Error("الملف غير موجود في مساحة المستخدم");
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: row.name.slice(0, 50) });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: row.name.slice(0, 50) },
          result: `بيانات الملف: ${row.name}\n- النوع: ${row.mime}\n- الحجم: ${(row.size / 1024).toFixed(1)}KB\n- الفئة: ${row.category}\n- المصدر: ${row.origin}\n- التاريخ: ${row.createdAt.toISOString()}\n- المعرف: ${row.id}`,
        };
      }
      case "library_search": {
        const { db } = await import("@/lib/db");
        const { libraryOwnershipFilter } = await import("./assets");
        const q = String(call.args.query ?? "").trim();
        const filter = libraryOwnershipFilter(userId || null);
        const items = await db.libraryItem.findMany({
          where: q ? { AND: [filter, { OR: [{ name: { contains: q } }, { content: { contains: q } }] }] } : filter,
          orderBy: { createdAt: "desc" },
          take: 40,
          select: { id: true, name: true, type: true, origin: true, mime: true, size: true, createdAt: true },
        });
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: `${items.length} نتيجة` });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: `${items.length} نتيجة` },
          result: items.length
            ? `نتايج المكتبة (${items.length}):\n${items.map((i) => `- ${i.name} · ${i.type} · ${i.origin} · id=${i.id}`).join("\n")}`
            : `مفيش نتايج في مكتبة المستخدم${q ? ` لكلمة "${q}"` : ""}.`,
        };
      }
      case "library_read": {
        const { db } = await import("@/lib/db");
        const { libraryOwnershipFilter } = await import("./assets");
        const id = String(call.args.id ?? "");
        const item = await db.libraryItem.findFirst({
          where: { AND: [libraryOwnershipFilter(userId || null), { id: id || "__none__" }] },
        });
        if (!item) throw new Error("العنصر غير موجود في مكتبة المستخدم");
        let content = item.content ?? "";
        if (!content && item.dataBase64 && item.mime && item.mime.startsWith("text/")) {
          content = Buffer.from(item.dataBase64, "base64").toString("utf8");
        }
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: item.name.slice(0, 50) });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: item.name.slice(0, 50) },
          result: `عنصر المكتبة: ${item.name} (${item.type} · ${item.origin})\n${content ? `\nالمحتوى:\n${content.slice(0, 30000)}` : item.dataBase64 ? "\n(أصل ثنائي — استخدمي downloadUrl للتنزيل)" : "\n(مفيش محتوى نصي)"}`,
        };
      }
      // ── V33 — سد ثغرة «الادّعاء بالحفظ» (اختبار B2 في الإنتاج: الوكيلة
      // كانت بتقول «اتحفظ في مكتبتك» من غير أي صف LibraryItem). أداة
      // حقيقية بتكتب ملف نصي في مكتبة المستخدم — نفس حقول مسار الرفع
      // بالظبط (upload/route.ts) — وترجّع تأكيد بالمعرف والحجم. كتابة
      // محلية في الداتابيز زي memory_save: بلا بوابة حصة.
      // ── V35 (§7) — استكمال سلسلة البقاء الكاملة:
      // (1) عمود content بيتعبّى للنصوص → library_search بيلقى الملف
      //     بمحتواه مش بالاسم بس (كانت البحث بتفشل والقراءة تشتغل).
      // (2) origin = "chat" + meta بالمنشأ (session/message) → الواجهة
      //     بتسمّيه «من المحادثة» بصدق مش «رفعك».
      // (3) upsert بالاسم لكل مستخدم → إعادة الحفظ/المحاولة التانية
      //     بتحدّث نفس الصف (idempotent) بدل تكرارات.
      // (4) مرآة FileAsset (saveUserFile) → الملف بيبان في صفحة ملفاتي
      //     وفي سياق الملفات لكل دور جاي — زي الرفع بالظبط. ──
      case "library_write": {
        if (!userId) throw new Error("المستخدم غير متاح");
        const { db } = await import("@/lib/db");
        const content = String(call.args.content ?? "");
        if (!content.trim()) throw new Error("محتوى الملف مطلوب (content)");
        // تعقيم الاسم: بلا فواصل مسارات + حد ١٢٠ حرف
        const name =
          String(call.args.name ?? "").replace(/[/\\]/g, "").trim().slice(0, 120) ||
          "ملف.txt";
        // ميم نصي بس (text/*) — أمان ضد كتابة أنواع ثنائية بالنيابة عن المستخدم
        const mime = String(call.args.mime ?? "text/plain").trim().toLowerCase() || "text/plain";
        if (!mime.startsWith("text/")) {
          throw new Error(`library_write بيحفظ ملفات نصية بس (text/*) — الميم «${mime}» مرفوض`);
        }
        const buf = Buffer.from(content, "utf8");
        const dataBase64 = buf.toString("base64");
        const meta = {
          sessionId: user?.sessionId ?? null,
          via: "library_write",
          source: "agent",
          savedAt: new Date().toISOString(),
        };
        // (4) المرآة الدايمة: قرص المستخدم + FileAsset بالملكية
        const { saveUserFile } = await import("./user-files");
        const savedFile = await saveUserFile({
          userId,
          category: "library",
          origin: "chat",
          name,
          mime,
          dataBase64,
          meta,
        });
        // (3) upsert بالاسم — نفس الاسم = تحديث نفس الصف (لا تكرارات)
        const existing = await db.libraryItem.findFirst({
          where: { userId, name, type: "file" },
          orderBy: { createdAt: "desc" },
          select: { id: true, fileId: true },
        }).catch(() => null);
        const item = existing
          ? await db.libraryItem.update({
              where: { id: existing.id },
              data: {
                origin: "chat",
                mime: mime.slice(0, 100),
                size: buf.length,
                content: content.slice(0, 100_000),
                dataBase64,
                fileId: savedFile?.id ?? existing.fileId,
                meta: JSON.stringify(meta).slice(0, 4000),
              },
            })
          : await db.libraryItem.create({
              data: {
                userId,
                origin: "chat",
                type: "file",
                name,
                mime: mime.slice(0, 100),
                size: buf.length,
                content: content.slice(0, 100_000),
                dataBase64,
                fileId: savedFile?.id ?? null,
                meta: JSON.stringify(meta).slice(0, 4000),
              },
            });
        const confirm = {
          ok: true,
          id: item.id,
          name,
          size: buf.length,
          updated: Boolean(existing),
          inMyFiles: Boolean(savedFile),
        };
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: name.slice(0, 50) });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: name.slice(0, 50) },
          result: `اتحفظ فعليًا في مكتبة المستخدم (صف LibraryItem حقيقي${existing ? " — حدّثت الملف الموجود بنفس الاسم" : ""}): ${JSON.stringify(confirm)}
- الملف: ${name} · ${mime} · ${buf.length} بايت (${(buf.length / 1024).toFixed(1)}KB)
- المعرف: ${item.id} — بيتقرا تاني بـ library_read {"id":"${item.id}"} والمستخدم يلاقيه في صفحة المكتبة${savedFile ? " وصفحة ملفاتي" : ""}.
بلّغي المستخدم بالتفاصيل دي زي ما هي — ده سجل حقيقي مش وعد.`,
        };
      }
      // ── V28: ساندبوكس المستخدم (Full Capability Docker — أمر المالك):
      // الوكيل بيعمل container لمستخدمه، بينفذ كود Python/معالجة ملفات/
      // تحليل بيانات، والمخارج بتتحفظ في مساحة المستخدم الدايمة. ──
      case "sandbox_run": {
        const command = String(call.args.command ?? "").slice(0, 8000);
        if (!command.trim()) throw new Error("مفيش أمر للتنفيذ");
        // V32 — نفس حصة الساندبوكس اليومية (١٢ إنشاء/يوم) بتاعة المسار
        const gate = await toolQuotaGate("sandbox", user, cookie);
        if (!gate.ok) {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "حد الساندبوكس اليومي" });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: "حد الساندبوكس اليومي" },
            result: `الساندبوكس مرفوض من الحصة اليومية: ${gate.denied} — بلّغي المستخدم بصدق (نفّدي بالترمنال لو وضع شغل).`,
          };
        }
        const startedAt = Date.now();
        const { dockerAvailable, createSandbox, execInSandbox, destroySandbox } = await import("./sandbox");
        if (!(await dockerAvailable())) {
          // V33 — المزود (Docker) نفسه مش متاح بعد الحجز → تسوية صادقة
          await settleToolFailure(gate.usageId, "docker_unavailable", startedAt);
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: "Docker مش متاح" },
            result: "بيئة التنفيذ الحالية مفيهاش Docker daemon (بيئة معاينة). نفّذي المطلوب بأدواتك المتاحة (الترمنال متاح في وضع الشغل) — أو اشرحي للمستخدم إن الساندبوكس الكامل متاح على سيرفر الإنتاج.",
          };
        }
        onEvent({ tool: call.tool, status: "running", labelAr: label, detail: "إنشاء الساندبوكس" });
        let created: Awaited<ReturnType<typeof createSandbox>>;
        try {
          created = await createSandbox(requireToolOwner(userId), cookie);
        } catch (err) {
          // V33 — فشل الإنشاء نفسه → تسوية صادقة
          await settleToolFailure(gate.usageId, (err as Error).name?.slice(0, 80), startedAt);
          throw err;
        }
        if (!created.ok || !created.sessionId) {
          // V33 — الإنشاء رجّع فشل → تسوية صادقة
          await settleToolFailure(gate.usageId, "sandbox_create_failed", startedAt);
          throw new Error(created.error ?? "فشل إنشاء الساندبوكس");
        }
        try {
          const r = await execInSandbox(requireToolOwner(userId), created.sessionId, command, 90000);
          await destroySandbox(requireToolOwner(userId), created.sessionId, { collect: true });
          if (!r.ok) {
            // V33 — فشل التنفيذ جوه الساندبوكس → تسوية صادقة
            await settleToolFailure(gate.usageId, "sandbox_exec_failed", startedAt);
          }
          onEvent({ tool: call.tool, status: r.ok ? "done" : "failed", labelAr: label, detail: r.ok ? "تم التنفيذ والدمار" : "فشل التنفيذ" });
          return {
            event: { tool: call.tool, status: r.ok ? "done" : "failed", labelAr: label, detail: r.ok ? "تم التنفيذ" : "فشل" },
            result: `ناتج الساندبوكس (Python/Node) — والمخارج اتحفظت في مساحة المستخدم:\n${r.output ?? ""}`,
          };
        } catch (err) {
          // V33 — التنفيذ رمى خطأ بعد الحجز → تسوية صادقة
          await settleToolFailure(gate.usageId, (err as Error).name?.slice(0, 80), startedAt);
          throw err;
        } finally {
          // أمان: الدمار مضمون حتى لو رجّع خطأ
          void destroySandbox(requireToolOwner(userId), created.sessionId, { collect: true }).catch(() => undefined);
        }
      }
      case "sandbox_install": {
        const pkg = String(call.args.package ?? "").slice(0, 200);
        if (!pkg.trim()) throw new Error("مفيش اسم حزمة");
        const result = await executeTool({ tool: "sandbox_run", args: { command: `pip install --no-cache-dir ${JSON.stringify(pkg)} 2>&1 | tail -3` } }, onEvent, cookie, mode, userId, user);
        return result;
      }
      case "rpc_call": {
        const method = String(call.args.method ?? "");
        const params = (call.args.params && typeof call.args.params === "object"
          ? call.args.params : {}) as Record<string, unknown>;
        if (!/^[a-z][a-z0-9_.]{1,80}$/i.test(method)) throw new Error("اسم ميثود غير سليم");
        // AUDIT-SYNTHESIS: adminish methods are admin-only, mirroring
        // platform.rpc. Hermes still enforces per-user gating as a second
        // layer, but Selena must not forward admin methods for normal users.
        if (ADMINISH_METHOD_RE.test(method) && !isToolAdmin(user)) {
          throw new Error("الميثود دي للأدمن بس");
        }
        const r = await hermesRpc(method, params, cookie ?? "");
        onEvent({ tool: call.tool, status: r.ok ? "done" : "failed", labelAr: label, detail: method });
        return {
          event: { tool: call.tool, status: r.ok ? "done" : "failed", labelAr: label, detail: method },
          result: r.ok
            ? `نتيجة ${method}: ${JSON.stringify(r.result).slice(0, 6000)}`
            : `النداء فشل: ${r.error}`,
        };
      }
      // ═════════════════════════════════════════════════════════════
      // V32 — AI Capability Parity (أمر المالك): الوكيلة بتوظف قدرات
      // المنصة نفسها بالنيابة عن المستخدم — نفس الترخيص/الملكية/الحصة.
      // ═════════════════════════════════════════════════════════════
      case "capabilities_list": {
        const { searchCapabilities, capabilityStats } = await import("./capability-registry");
        const query = String(call.args.query ?? "").slice(0, 200) || undefined;
        const category = String(call.args.category ?? "").slice(0, 40) || undefined;
        // EXECUTION-R4: server-side agent discovery only (never sent to
        // the browser as a catalog). includeRpc stays true here so the
        // agent can route RPC-only capabilities; execution is still
        // gated by level in rpc-registry.ts at call time.
        const res = query || category ? searchCapabilities(query, category, { includeRpc: true }) : null;
        const stats = capabilityStats();
        const list = res?.capabilities ?? (await import("./capability-registry")).CAPABILITY_REGISTRY.map((c) => ({
          id: c.id, nameAr: c.nameAr, category: c.category, descriptionAr: c.descriptionAr,
          aiTool: c.aiTool, rpcMethod: c.rpcMethod, params: c.params, sideEffect: c.sideEffect,
          confirmation: c.confirmation, execution: c.execution, status: c.status,
          statusNoteAr: c.statusNoteAr, plan: c.plan, billing: c.billing,
          invokeAr: c.aiTool ? `[[SELENA_TOOL]] ${c.aiTool}` : "",
        }));
        const lines = list.slice(0, 60).map((c) => {
          const params = c.params.length
            ? ` باراميترات: ${c.params.map((p) => `${p.name}${p.required ? "" : "?"}`).join(", ")}`
            : "";
          const st = c.status !== "live" ? ` [${c.status}${c.statusNoteAr ? `: ${c.statusNoteAr}` : ""}]` : "";
          const plan = c.plan?.minPlan ? ` (باقة ${c.plan.minPlan}+)` : "";
          return `• ${c.nameAr} — ${c.descriptionAr}${params}${plan}${st}
  نداء: ${c.aiTool ? `[[SELENA_TOOL]] ${c.aiTool} {…}` : c.rpcMethod ? `rpc_call بميثود ${c.rpcMethod}` : "(واجهة فقط)"}`;
        });
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: `${list.length} قدرة` });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: `${list.length} قدرة` },
          result: `قدرات المنصة المتاحة (${list.length}${res?.query ? ` لبحث "${res.query}"` : " — الكل"}):
${lines.join("\n")}

(الإجمالي ${stats.total} قدرة · ${stats.aiAddressable} للنداء المباشر. الأدوات بتترفض بصدق لو الباقة/الحصة/الإعداد ما بيسمحش — بلّغي السبب زي ما هو.)`,
        };
      }
      case "schedule_create": {
        if (!userId) throw new Error("الجدولة محتاجة حساب — سجّل الدخول");
        const { db } = await import("@/lib/db");
        const { computeNextRun } = await import("./scheduler");
        const name = String(call.args.name ?? "").trim().slice(0, 120);
        const prompt = String(call.args.prompt ?? "").trim().slice(0, 4000);
        if (!name || !prompt) throw new Error("الاسم والأمر مطلوبين (name + prompt)");
        // ── V34 (١) حارس التضاعف: التشغيلة المجدولة نفسها مبتنشئش
        // مهام جديدة — إثبات الإنتاج: عامل «فكّرني بعد دقيقتين» اتنفذ
        // فولد مهمة تذكير جديدة كل تشغيلة (سلسلة لا نهائية).
        if (user?.sessionId) {
          const parentTask = await db.scheduledTask
            .findUnique({ where: { id: user.sessionId } })
            .catch(() => null);
          if (parentTask) {
            onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "منع تضاعف المهام" });
            return {
              event: { tool: call.tool, status: "failed", labelAr: label, detail: "منع تضاعف المهام" },
              result: "الدور ده نفسه تشغيلة مهمة مجدولة — مينفعش تولّد مهمة مجدولة جديدة جواها (ده كان بيعمل سلسلة مهام لا نهائية). سلّمي نتيجة التشغيلة للمستخدم وبس.",
            };
          }
        }
        // ── V34 (٢) سقف أمان: ٢٥ مهمة شغالة لكل مستخدم (يمنع التضخم
        // غير المحدود اللي بيحرق الحصة ويسبّم)
        const activeCount = await db.scheduledTask.count({ where: { userId, enabled: true } });
        if (activeCount >= 25) {
          throw new Error("وصلت الحد الأقصى (٢٥ مهمة مجدولة شغالة) — استخدمي schedule_list وامسحي/وقّفي مهمة قديمة الأول");
        }
        const scheduleKind = ["once", "interval", "daily", "weekly", "monthly"].includes(String(call.args.scheduleKind))
          ? String(call.args.scheduleKind) : "interval";
        // V34 — «مرة واحدة» هو الافتراضي للتذكير الواحد (قبل كده كل
        // «فكّرني بعد كذا» كانت بتتبني مهمة interval متكررة للأبد).
        const intervalMinutes = Math.min(Math.max(Number(call.args.intervalMinutes) || (scheduleKind === "once" ? 5 : 60), 1), 60 * 24 * 30);
        const atTime = /^\d{1,2}:\d{2}$/.test(String(call.args.atTime ?? "")) ? String(call.args.atTime) : null;
        const atDays = String(call.args.atDays ?? "").slice(0, 40) || null;
        const nextRunAt = computeNextRun({ kind: scheduleKind as "once", intervalMinutes, atTime, atDays });
        if (!nextRunAt) throw new Error("الجدولة غير صالحة (الأيام/الوقت)");
        const task = await db.scheduledTask.create({
          data: {
            userId,
            name,
            prompt,
            mode: call.args.mode === "work" ? "work" : "chat",
            scheduleKind,
            intervalMinutes,
            atTime,
            atDays,
            enabled: true,
            nextRunAt,
          },
        });
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: name.slice(0, 40) });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: name.slice(0, 40) },
          result: `المهمة المجدولة اتعملت فعليًا (معرّفها ${task.id}):
- الاسم: ${name}
- الأمر: ${prompt.slice(0, 200)}
- الجدولة: ${scheduleKind === "once" ? `مرة واحدة ${atTime ? `الساعة ${atTime}` : `بعد ${intervalMinutes} دقيقة`}` : scheduleKind === "interval" ? `كل ${intervalMinutes} دقيقة` : `${scheduleKind} ${atTime ?? ""} ${atDays ?? ""}`}
- أول تشغيل: ${nextRunAt.toLocaleString("ar-EG")}
${scheduleKind === "once" ? "(مهمة مرة واحدة — بعد التنفيذ بتقفل لوحدها)" : "(مهمة متكررة)"}
النتايج بتتحفظ في جلسة المهمة والمستخدم يشوفها من صفحة المهام المجدولة. بلّغيه بالتفاصيل دي.`,
        };
      }
      case "schedule_list": {
        if (!userId) throw new Error("محتاجة حساب");
        const { db } = await import("@/lib/db");
        const tasks = await db.scheduledTask.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          take: 50,
        });
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: `${tasks.length} مهمة` });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: `${tasks.length} مهمة` },
          result: tasks.length
            ? `مهامك المجدولة (${tasks.length}):
${tasks.map((t) => `- [${t.enabled ? "شغالة" : "متوقفة"}] ${t.name} (id=${t.id}) · ${t.scheduleKind === "once" ? `مرة واحدة ${t.atTime ? `الساعة ${t.atTime}` : `بعد ${t.intervalMinutes} د`}` : t.scheduleKind === "interval" ? `كل ${t.intervalMinutes} د` : `${t.scheduleKind} ${t.atTime ?? ""}`} · آخر تشغيل: ${t.lastStatus ?? "—" } · القادم: ${t.nextRunAt?.toLocaleString("ar-EG") ?? "—"}`).join("\n")}
(للحذف: schedule_delete {"id":"…"})`
            : "مفيش مهام مجدولة لسه — اعملي واحدة بـ schedule_create لو المستخدم عايز تذكير/متابعة دورية.",
        };
      }
      case "schedule_delete": {
        if (!userId) throw new Error("محتاجة حساب");
        const { db } = await import("@/lib/db");
        const id = String(call.args.id ?? "").trim();
        if (!id) throw new Error("معرّف المهمة مطلوب (من schedule_list)");
        // الملكية: الحذف بيتم بشرط userId — مهمة حد تاني = غير موجودة
        const deleted = await db.scheduledTask.deleteMany({ where: { id, userId } });
        if (!deleted.count) throw new Error("المهمة دي مش موجودة في مهامك");
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: "اتحذفت" });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: "اتحذفت" },
          result: `المهمة المجدولة (${id}) اتحذفت فعليًا من مهام المستخدم — مش هتشتغل تاني.`,
        };
      }
      case "memory_save": {
        if (!userId) throw new Error("الذاكرة محتاجة حساب");
        const { saveMemoryNote } = await import("./memory");
        const content = String(call.args.content ?? "").trim().slice(0, 2000);
        if (!content) throw new Error("محتوى الملاحظة مطلوب (content)");
        const topic = call.args.topic ? String(call.args.topic).trim().slice(0, 60) : undefined;
        const r = await saveMemoryNote({ userId, content, topic });
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: topic ?? "محفوظة" });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: topic ?? "محفوظة" },
          result: `اتحفظت في الذاكرة الدايمة (${r.id}) — هتوصلك تلقائيًا في كل المحادثات الجاية لحساب المستخدم ده.`,
        };
      }
      case "memory_search": {
        if (!userId) throw new Error("محتاجة حساب");
        const { searchMemoryNotes } = await import("./memory");
        const notes = await searchMemoryNotes(userId, String(call.args.query ?? "").slice(0, 200) || undefined);
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: `${notes.length} ملاحظة` });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: `${notes.length} ملاحظة` },
          result: notes.length
            ? `الذاكرة الدايمة (${notes.length}):
${notes.map((n) => `- ${n.topic ? `[${n.topic}] ` : ""}${n.content.slice(0, 300)} (${n.createdAt.toLocaleDateString("ar-EG")})`).join("\n")}`
            : "الذاكرة فاضية لسه — احفظي الملاحظات المهمة بـ memory_save كل ما توصلك معلومة تستاهل.",
        };
      }
      case "account_usage": {
        if (!userId) throw new Error("محتاجة حساب");
        const { localUsageSummary } = await import("./credits");
        const summary = await localUsageSummary(userId);
        const plan = user?.plan ?? "غير معروفة";
        const credits = typeof user?.credits === "number" ? `${user.credits}` : "غير معروف";
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: plan });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: plan },
          result: `حساب المستخدم دلوقتي:
- الباقة: ${plan}
- رصيد الكريدتس: ${credits}
- استهلاك اليوم (بتوقيت القاهرة):
${summary.map((s) => `- ${s.labelAr}: ${s.used}/${s.limit ?? "∞"}`).join("\n")}
(الأرقام دي من سجل الاستخدام الحقيقي — نفس اللي بيظهر في صفحة الحساب.)`,
        };
      }
      case "settings_get": {
        if (!userId) throw new Error("محتاجة حساب");
        const { db } = await import("@/lib/db");
        const settingsId = `user:${String(userId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64)}`;
        const s = await db.userSettings.upsert({
          where: { id: settingsId },
          update: {},
          create: { id: settingsId },
        });
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: s.voice ?? "" });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: s.voice ?? "" },
          result: `إعدادات المستخدم الحالية: صوت الرد ${s.voice ?? "tongtong"} · ثيم الواجهة ${s.theme ?? "افتراضي"} · مستوى التفكير ${s.thinkingLevel ?? "none"}. (قراءة فقط — التغيير من صفحة الإعدادات بيده.)`,
        };
      }
      case "models_list": {
        const { allowedModels } = await import("./models");
        const plan = user?.plan ?? "free";
        const models = allowedModels(plan);
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: `${models.length} موديل` });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: `${models.length} موديل` },
          result: `الموديلات المتاحة لباقة المستخدم (${plan}) — ${models.length}:
${models.map((m) => `- ${m.name}${m.paidOnly ? " (مدفوع)" : ""} — ${m.roleAr}`).join("\n")}`,
        };
      }
      case "transcribe_audio": {
        if (!userId) throw new Error("التفريغ محتاج حساب + ملف في مساحتك");
        // V32 — نفس حصة التفريغ اليومية بتاعة مسار /transcribe
        const gate = await toolQuotaGate("asr", user, cookie);
        if (!gate.ok) {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "حد التفريغ اليومي" });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: "حد التفريغ اليومي" },
            result: `التفريغ مرفوض من الحصة اليومية: ${gate.denied} — بلّغي المستخدم بصدق.`,
          };
        }
        const startedAt = Date.now();
        try {
          const { getFileForUser, findFileByName } = await import("./user-files");
          const row = call.args.id
            ? await getFileForUser(userId, String(call.args.id))
            : await findFileByName(userId, String(call.args.name ?? ""));
          if (!row) throw new Error("ملف الصوت مش موجود في مساحة المستخدم — استخدمي file_list الأول");
          const { transcribe } = await import("./tts");
          const b64 = (await (await import("fs/promises")).readFile(row.path)).toString("base64");
          const text = await transcribe(b64, row.mime || "audio/webm");
          onEvent({ tool: call.tool, status: "done", labelAr: label, detail: row.name.slice(0, 40) });
          return {
            event: { tool: call.tool, status: "done", labelAr: label, detail: row.name.slice(0, 40) },
            result: `تفريغ «${row.name}»:\n${text.slice(0, 8000) || "(مفيش كلام واضح)"}`,
          };
        } catch (err) {
          // V33 — المزود/الملف فشلوا بعد الحجز → تسوية صادقة
          await settleToolFailure(gate.usageId, (err as Error).name?.slice(0, 80), startedAt);
          throw err;
        }
      }
      case "message_send": {
        if (!userId) throw new Error("الإرسال محتاج حساب + وصلات مفعّلة");
        const { db } = await import("@/lib/db");
        const channel = String(call.args.channel ?? call.args.provider ?? "").toLowerCase();
        const text = String(call.args.text ?? call.args.message ?? "").trim().slice(0, 3000);
        if (!text) throw new Error("نص الرسالة مطلوب (text)");
        if (channel !== "telegram" && channel !== "whatsapp") {
          throw new Error("القناة لازم تكون telegram أو whatsapp");
        }
        const conn = await db.integrationConnection.findFirst({ where: { userId, provider: channel } });
        // ── WhatsApp: البوابة السحابية شرط فعلي للإرسال — بلا بوابة = blocked صادق
        if (channel === "whatsapp") {
          const { gatewayCall } = await import("./gateway");
          const { isProdBackend } = await import("./llm");
          let gatewayReady = false;
          let detail = "";
          if (isProdBackend()) {
            try {
              const res = await gatewayCall("dashboard", "/api/admin/channels/whatsapp", "GET", undefined, undefined, cookie ?? "");
              gatewayReady = res.ok;
              detail = res.ok ? "البوابة حية" : `البوابة رجعت ${res.status}`;
            } catch (err) {
              detail = (err as Error).message?.slice(0, 120) ?? "تعذر الوصول للبوابة";
            }
          } else {
            detail = "بيئة معاينة — مفيش بوابة إنتاج";
          }
          if (!gatewayReady) {
            onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "البوابة غير مهيأة" });
            return {
              event: { tool: call.tool, status: "failed", labelAr: label, detail: "البوابة غير مهيأة" },
              result: `إرسال الواتساب مش متاح فعليًا دلوقتي: بوابة الواتساب السحابية على السيرفر غير مهيأة (${detail}). بلّغي المستخدم بالسبب الحقيقي ده بالظبط — ممنوع ادّعاء الإرسال أو «هتبعت حالًا». سجّلي المهمة عندك وكمّلي.`,
            };
          }
          // البوابة حية → إرسال حقيقي عبر قنوات المنصة (to = الرقم المسجل/المطلوب)
          try {
            const res = await gatewayCall("dashboard", "/api/admin/channels/whatsapp", "POST",
              { action: "send", to: String(call.args.to ?? conn?.phone ?? ""), text },
              undefined, cookie ?? "");
            const ok = res.ok && !((res.data as { error?: unknown })?.error);
            onEvent({ tool: call.tool, status: ok ? "done" : "failed", labelAr: label, detail: ok ? "اتبعتت" : "البوابة رفضت" });
            return {
              event: { tool: call.tool, status: ok ? "done" : "failed", labelAr: label, detail: ok ? "اتبعتت" : "البوابة رفضت" },
              result: ok
                ? `رسالة الواتساب اتبعتت فعليًا عبر بوابة المنصة (${JSON.stringify(res.data).slice(0, 300)}).`
                : `البوابة رفضت الإرسال: ${JSON.stringify(res.data).slice(0, 400)} — بلّغي الرد الحقيقي ده.`,
            };
          } catch (err) {
            throw new Error(`فشل نداء بوابة الواتساب: ${(err as Error).message?.slice(0, 120)}`);
          }
        }
        // ── Telegram: Bot API حقيقي (توكن موجود + اتصال المستخدم متواصل)
        if (!process.env.TELEGRAM_BOT_TOKEN) {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "التوكن غير مهيأ" });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: "التوكن غير مهيأ" },
            result: "إرسال تيليجرام مش متاح: TELEGRAM_BOT_TOKEN لسه مش مهيأ على السيرفر — الحالة دي حقيقية، بلّغيها بصدق.",
          };
        }
        if (!conn || conn.status !== "connected") {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "مفيش اتصال تيليجرام" });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: "مفيش اتصال تيليجرام" },
            result: "مفيش اتصال تيليجرام متواصل لحساب المستخدم — اطلبي منه يربط حسابه من صفحة الوصلات ويبعت رسالة أولية للبوت، وبعدين الإرسال يشتغل فعليًا.",
          };
        }
        // تحديد chat_id: من meta المحفوظ أو حلّه من getUpdates بمعرف المستخدم
        const meta = conn.meta ? (JSON.parse(conn.meta) as { chatId?: string; bot?: string }) : {};
        let chatId = typeof meta.chatId === "string" && meta.chatId ? meta.chatId : "";
        if (!chatId && conn.handle) {
          try {
            const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getUpdates?limit=100`, {
              signal: AbortSignal.timeout(10000),
            });
            const j = (await r.json().catch(() => ({}))) as {
              ok?: boolean;
              result?: Array<{ message?: { chat?: { id?: number }; from?: { username?: string } } }>;
            };
            const hit = (j.result ?? []).find(
              (u) => u.message?.from?.username?.toLowerCase() === conn.handle!.toLowerCase()
            );
            if (hit?.message?.chat?.id) chatId = String(hit.message.chat.id);
          } catch {
            // حلّ الـchat_id فشل — هيتبلّغ بصدق تحت
          }
        }
        if (!chatId) {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: "chat_id مش متوفر" });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: "chat_id مش متوفر" },
            result: `الاتصال موجود بس مفيش محادثة مفتوحة مع البوت من حساب المستخدم (${conn.handle ?? "?"}) — اطلبي منه يفتح البوت ويبعت أي رسالة واحدة، وبعدها الإرسال يشتغل فعليًا (بنحلّ المحادثة تلقائيًا وقتها).`,
          };
        }
        // حفظ chat_id المحلول للمرة الجاية
        if (meta.chatId !== chatId) {
          await db.integrationConnection.update({
            where: { id: conn.id },
            data: { meta: JSON.stringify({ ...meta, chatId }) },
          }).catch(() => undefined);
        }
        const sendRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chatId, text }),
          signal: AbortSignal.timeout(15000),
        });
        const sj = (await sendRes.json().catch(() => ({}))) as { ok?: boolean; description?: string };
        if (!sj.ok) {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: sj.description?.slice(0, 60) ?? "رفض" });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: sj.description?.slice(0, 60) ?? "رفض" },
            result: `تيليجرام رفض الإرسال: ${sj.description ?? `HTTP ${sendRes.status}`} — بلّغي الرد الحقيقي ده للمستخدم.`,
          };
        }
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: "اتبعتت على تيليجرام" });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: "اتبعتت على تيليجرام" },
          result: `رسالة التيليجرام اتبعتت فعليًا لحساب المستخدم${conn.handle ? ` (@${conn.handle})` : ""}:\n«${text.slice(0, 400)}»`,
        };
      }
      case "welcome_send": {
        // ── WELCOME-1 (أمر المالك 2026-10-20): رسالة الترحيب الواحدة ──
        // مستقلة تمامًا عن الباقة — مرة واحدة بس في عمر الحساب، ومفيش
        // فاصل رسايل ولا حصة. الحماية المزدوجة: ذاكرة + Setting في القاعدة.
        if (!userId) throw new Error("الإرسال محتاج حساب");
        const { db } = await import("@/lib/db");
        const { welcomeKey, welcomeAlreadySentCached, markWelcomeSentCached } = await import("./plan-limits");

        // ١) هل اتبعتت قبل كده؟ (ذاكرة) → منع التكرار
        if (welcomeAlreadySentCached(String(userId))) {
          onEvent({ tool: call.tool, status: "done", labelAr: label, detail: "اتبعتت قبل كده" });
          return {
            event: { tool: call.tool, status: "done", labelAr: label, detail: "اتبعتت قبل كده" },
            result: "العضو ده خد رسالة الترحيب الواحدة بالفعل — مفيش إرسال تاني (قاعدة رسالة واحدة لكل مستخدم).",
          };
        }
        // ٢) من الداتابيز كمان (بقاء عبر إعادة التشغيل)
        const wkey = welcomeKey(String(userId));
        try {
          const seen = await db.setting.findUnique({ where: { key: wkey } });
          if (seen) {
            markWelcomeSentCached(String(userId));
            onEvent({ tool: call.tool, status: "done", labelAr: label, detail: "اتبعتت قبل كده" });
            return {
              event: { tool: call.tool, status: "done", labelAr: label, detail: "اتبعتت قبل كده" },
              result: "العضو ده خد رسالة الترحيب الواحدة بالفعل (مسجّلة في القاعدة) — مفيش إرسال تاني.",
            };
          }
        } catch { /* فشل قراءة الإعداد ما يمنعش الإرسال — الحماية بالذاكرة موجودة */ }

        const wtext = String(call.args.text ?? "").trim().slice(0, 1200) ||
          "أهلاً بيك في منصة سيلينا! 🌟\nده رقم التواصل الرسمي — كلمني في أي وقت لو محتاج أي حاجة.";
        const wch = String(call.args.channel ?? "whatsapp").toLowerCase();
        const wto = String(call.args.to ?? "").trim();

        let sent = false;
        let detailMsg = "";

        if (wch === "whatsapp") {
          const { gatewayCall } = await import("./gateway");
          const { isProdBackend } = await import("./llm");
          if (!isProdBackend()) {
            throw new Error("بيئة معاينة — مفيش بوابة إنتاج");
          }
          if (!wto) throw new Error("رقم الواتساب مطلوب (to) — بالصيغة الدولية بدون +");
          const res = await gatewayCall("dashboard", "/api/admin/channels/whatsapp", "POST",
            { action: "send", to: wto, text: wtext }, undefined, cookie ?? "");
          sent = res.ok && !((res.data as { error?: unknown })?.error);
          detailMsg = sent ? "اتبعتت على واتساب" : `البوابة رفضت: ${JSON.stringify(res.data).slice(0, 300)}`;
        } else if (wch === "telegram") {
          if (!process.env.TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN غير مهيأ على السيرفر");
          if (!wto) throw new Error("معرف التيليجرام مطلوب (to)");
          const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: wto, text: wtext }),
            signal: AbortSignal.timeout(15000),
          });
          const j = (await r.json().catch(() => ({}))) as { ok?: boolean; description?: string };
          sent = !!j.ok;
          detailMsg = sent ? "اتبعتت على تيليجرام" : `تيليجرام رفض: ${j.description ?? `HTTP ${r.status}`}`;
        } else {
          throw new Error("القناة لازم تكون whatsapp أو telegram");
        }

        if (!sent) {
          onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: detailMsg.slice(0, 80) });
          return {
            event: { tool: call.tool, status: "failed", labelAr: label, detail: detailMsg.slice(0, 80) },
            result: `رسالة الترحيب ما اتبعتتش: ${detailMsg} — بلّغي السبب الحقيقي ده للمستخدم (ممنوع تدّعي الإرسال).`,
          };
        }

        // نجح → سجّل الاستهلاك الواحد (ذاكرة + قاعدة)
        markWelcomeSentCached(String(userId));
        try {
          await db.setting.upsert({
            where: { key: wkey },
            update: { value: JSON.stringify({ at: new Date().toISOString(), to: wto, channel: wch }) },
            create: { key: wkey, value: JSON.stringify({ at: new Date().toISOString(), to: wto, channel: wch }) },
          });
        } catch { /* لو فشل الحفظ، الذاكرة بتمنع التكرار في الجلسة الحالية */ }

        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: detailMsg });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: detailMsg },
          result: `✅ رسالة الترحيب الواحدة اتبعتت فعليًا على ${wch} إلى ${wto}. مفيش رسالة تانية لنفس العضو (قاعدة: رسالة واحدة لكل مستخدم — حتى المجاني).`,
        };
      }
      case "workout_plan": {
        if (!userId) throw new Error("محتاجة حساب");
        const { db } = await import("@/lib/db");
        const plan = await db.workoutPlan.findFirst({
          where: { userId },
          orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
          include: { exercises: { orderBy: [{ dayIndex: "asc" }, { orderInDay: "asc" }] } },
        });
        onEvent({ tool: call.tool, status: "done", labelAr: label, detail: plan?.title.slice(0, 40) ?? "مفيش خطة" });
        return {
          event: { tool: call.tool, status: "done", labelAr: label, detail: plan?.title.slice(0, 40) ?? "مفيش خطة" },
          result: plan
            ? `خطة المستخدم الرياضية «${plan.title}»:
${plan.exercises.map((e) => `- يوم ${e.dayIndex + 1}: ${e.name} (${e.muscle} · ${e.sets}×${e.reps} · ${e.equipment})`).join("\n")}`
            : "مفيش خطة رياضية محفوظة للمستخدم لسه — الخطة بتتعمل من صفحة الجدول الرياضي.",
        };
      }
      default:
        throw new Error(`أداة غير معروفة: ${call.tool}`);
    }
  } catch (err) {
    const msg = (err as Error).message ?? "فشلت";
    onEvent({ tool: call.tool, status: "failed", labelAr: label, detail: msg.slice(0, 90) });
    return {
      event: { tool: call.tool, status: "failed", labelAr: label, detail: msg.slice(0, 90) },
      result: `الأداة فشلت: ${msg} — جرّبي مصدر أو طريقة تانية وكمّلي.`,
    };
  }
}
