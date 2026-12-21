// ═══════════════════════════════════════════════════════════════════
// SELENA LLM layer — prod: Gemini direct + OpenRouter (roster models)
// preview/sandbox: z-ai-web-dev-sdk
// ═══════════════════════════════════════════════════════════════════
import type { ChatMessage } from "./types";
import { db } from "@/lib/db";
import { isDailyQuotaError } from "./recovery-guards"; // D-gemini-429

export function isProdBackend(): boolean {
  return process.env.SELENA_BACKEND === "prod";
}

export interface LLMStreamHandlers {
  onDelta?: (text: string) => void;
}

// V33 (إصلاح فجوة إلغاء التوليد الأحادي): المحرك بيرمي TurnCancelledError
// من جوه onDelta عشان يقطع التوليد في نصه. بنميّزه بالاسم هنا (بدون
// استيراد من engine.ts عشان مفيش استيراد دائري) عشان سلاسل retry/fallback
// في llmComplete تعرف إنه قرار مستخدم — مش خطأ موديل.
function isTurnCancelledError(err: unknown): boolean {
  return err instanceof Error && err.name === "TurnCancelledError";
}

// V26 — مستويات التفكير (زرار التفكير جوه صندوق الكتابة — أي مستخدم)
// PARITY-RESET: القيم الحقيقية الثمانية بتاعة هيرمس (نفس عقد
// agent.reasoning_effort / session.create.reasoning_effort) — مفيش
// مستويات مخترعة. none = تفكير مقفول.
export type ThinkingLevel =
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "ultra";

export const THINKING_LEVELS: ThinkingLevel[] = [
  "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra",
];

export function isThinkingLevel(v: unknown): v is ThinkingLevel {
  return typeof v === "string" && (THINKING_LEVELS as string[]).includes(v);
}

// خريطة المستوى → جهد التفكير في OpenRouter (reasoning.effort)
// (المحرك المحلي للمعاينة — الجسر الحقيقي بيمرر القيمة زي ما هي لهيرمس)
const OR_REASONING_EFFORT: Record<Exclude<ThinkingLevel, "none">, string> = {
  minimal: "low",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "high",
  max: "high",
  ultra: "high",
};

// خريطة المستوى → ميزانية تفكير جوجل (thinkingBudget)
const GEMINI_THINKING_BUDGET: Record<Exclude<ThinkingLevel, "none">, number> = {
  minimal: 512,
  low: 1024,
  medium: 6144,
  high: 12288,
  xhigh: 18432,
  max: 24576,
  ultra: 32768,
};

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

function geminiKey(): string {
  const k = process.env.GEMINI_API_KEY || "";
  if (!k) throw new Error("GEMINI_API_KEY missing");
  return k;
}

let zai: Awaited<ReturnType<typeof import("z-ai-web-dev-sdk").default.create>> | null = null;
async function getZAI() {
  if (!zai) {
    const ZAI = (await import("z-ai-web-dev-sdk")).default;
    zai = await ZAI.create();
  }
  return zai;
}

// ---------- preview mode (sandbox) ----------
// The sandbox SDK's stream yields RAW SSE byte chunks (Uint8Array-like) —
// decode + parse them; also tolerate already-parsed chunk objects.
function rawText(chunk: unknown): string {
  if (chunk == null) return "";
  if (typeof chunk === "string") return chunk;
  if (ArrayBuffer.isView(chunk) || Array.isArray(chunk)) {
    return Buffer.from(chunk as unknown as Uint8Array).toString("utf8");
  }
  if (typeof chunk === "object") {
    const rec = chunk as Record<string, unknown>;
    if ("0" in rec && !("choices" in rec)) {
      const arr = Uint8Array.from(Object.values(rec).map((v) => Number(v)));
      return Buffer.from(arr).toString("utf8");
    }
  }
  return "";
}

function parseSseLine(line: string): string {
  const t = line.trim();
  if (!t.startsWith("data:")) return "";
  const payload = t.slice(5).trim();
  if (!payload || payload === "[DONE]") return "";
  try {
    const j = JSON.parse(payload) as { choices?: { delta?: { content?: string }; message?: { content?: string } }[] };
    return (j.choices?.[0]?.delta?.content ?? j.choices?.[0]?.message?.content ?? "") || "";
  } catch {
    return "";
  }
}

async function previewComplete(
  messages: ChatMessage[],
  handlers?: LLMStreamHandlers,
  thinking: ThinkingLevel = "none"
): Promise<string> {
  const client = await getZAI();
  const think: { type: "disabled" } | { type: "enabled" } =
    thinking === "none" ? { type: "disabled" } : { type: "enabled" };
  const stream = await client.chat.completions.create({
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    thinking: think,
    stream: true,
  });
  let full = "";
  // SSE lines can span multiple raw chunks — buffer until newline
  let lineBuf = "";
  const feed = (text: string) => {
    lineBuf += text;
    const lines = lineBuf.split("\n");
    lineBuf = lines.pop() ?? "";
    for (const line of lines) {
      const d = parseSseLine(line);
      if (d) {
        full += d;
        handlers?.onDelta?.(d);
      }
    }
  };
  try {
    for await (const chunk of stream as AsyncIterable<unknown>) {
      if (chunk == null) continue;
      // parsed object shape: {choices: [{delta: {content}}]}
      if (typeof chunk === "object" && (chunk as Record<string, unknown>).choices) {
        const c = (chunk as unknown as { choices: { delta?: { content?: string }; message?: { content?: string } }[] }).choices[0];
        const d = (c?.delta?.content ?? c?.message?.content ?? "") || "";
        if (d) {
          full += d;
          handlers?.onDelta?.(d);
        }
        continue;
      }
      // raw bytes/string — line-buffered SSE parse
      const raw = rawText(chunk);
      if (raw) feed(raw);
    }
  } catch (err) {
    // V33 — إلغاء منتصف التوليد: الكولباك رمى (TurnCancelledError من
    // المحرك) → أقفل ستريم الـSDK (ReadableStream.cancel) ورميها تاني —
    // نفس سلوك جيميني وأوبنروتر: مفيش ابتلاع ومفيش تكملة توليد ملغية.
    const s = stream as { cancel?: (reason?: unknown) => Promise<void> };
    try { await s.cancel?.(); } catch { /* already closed */ }
    throw err;
  }
  if (lineBuf.trim()) {
    const d = parseSseLine(lineBuf);
    if (d) {
      full += d;
      handlers?.onDelta?.(d);
    }
  }
  if (!full.trim()) {
    // streaming shape unsupported → non-streaming fallback
    const r = await client.chat.completions.create({
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      thinking: think,
    });
    full =
      (r as unknown as { choices?: { message?: { content?: string } }[] })?.choices?.[0]?.message?.content ?? "";
    if (full) handlers?.onDelta?.(full);
  }
  return full;
}

// ---------- prod: Gemini direct (default chat model) ----------
async function geminiComplete(
  messages: ChatMessage[],
  handlers?: LLMStreamHandlers,
  useSearch = false,
  thinking: ThinkingLevel = "none"
): Promise<string> {
  const model = process.env.GEMINI_CHAT_MODEL || "gemini-3.6-flash";
  // Convert to Gemini format (system → systemInstruction)
  // V33: طبّيع شكل المحتوى — Gemini بيرفض تكرار الأدوار المتتالية، ورسايل
  // النظام جوه contents، والمحتوى الفاضي، ومدخل model أخير بدون user بعده.
  // (1) كل رسايل النظام تتدمج في systemInstruction (مفصولة بـ\n\n)
  // (2) الأدوار: user→user · assistant→model · النظام بيتشال من contents
  // (3) المداخل المتتالية بنفس الدور تتدمج في مدخل واحد
  // (4) مدخل model أخير → مدخل user صريح يطلب تسليم الإجابة
  // (5) contents فاضي (كله نظام) → دور user اصطناعي للتحية
  const systemTexts = messages.filter((m) => m.role === "system").map((m) => m.content);
  type GContent = { role: "user" | "model"; parts: { text: string }[] };
  const contents: GContent[] = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    const role: "user" | "model" = m.role === "assistant" ? "model" : "user";
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts[0].text += "\n\n" + m.content;
    else contents.push({ role, parts: [{ text: m.content }] });
  }
  if (contents.length && contents[contents.length - 1].role === "model") {
    contents.push({ role: "user", parts: [{ text: "(تابعي من عندك وسلّمي الإجابة النهائية للمستخدم الآن بدون أدوات)" }] });
  }
  if (!contents.length) contents.push({ role: "user", parts: [{ text: "قدمي تحيتك للمستخدم" }] });

  const body: Record<string, unknown> = {
    contents,
    generationConfig: { temperature: 0.8, maxOutputTokens: 8192 },
  };
  // V26: وضع التفكير — ميزانية تفكير حسب المستوى (off = ديناميكي خفيف)
  if (thinking !== "none") {
    (body.generationConfig as Record<string, unknown>).thinkingConfig = {
      thinkingBudget: GEMINI_THINKING_BUDGET[thinking],
    };
  }
  if (systemTexts.length) body.systemInstruction = { parts: [{ text: systemTexts.join("\n\n") }] };
  if (useSearch) body.tools = [{ google_search: {} }];

  const res = await fetch(
    `${GEMINI_BASE}/models/${model}:streamGenerateContent?alt=sse&key=${geminiKey()}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      // V35 (§18): hung provider socket left turns `streaming` forever — a hard
      // deadline longer than any legitimate generation, shorter than the route's
      // maxDuration. Abort listeners are removed automatically once settled.
      signal: AbortSignal.timeout(180_000),
    }
  );
  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Gemini API ${res.status}: ${errText.slice(0, 400)}`);
  }
  let full = "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  // V33 (إصلاح فجوة الإلغاء): onDelta خرجت من try/catch الجتت المكسورة —
  // رمي الإلغاء من الكولباك كان بيتبلع كأنه chunk مكسور والتوليد بيكمل
  // للآخر. أي رمي → قفل الـreader (قطع خط HTTP) ورميها تاني للمحرك.
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let texts: { text?: string }[] = [];
        try {
          const j = JSON.parse(payload) as {
            candidates?: { content?: { parts?: { text?: string }[] } }[];
          };
          texts = j.candidates?.[0]?.content?.parts ?? [];
        } catch { /* skip malformed chunk */ }
        for (const p of texts) {
          if (p.text) {
            full += p.text;
            handlers?.onDelta?.(p.text);
          }
        }
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    throw err;
  }
  return full;
}

// ---------- prod: OpenRouter (the paying-users roster) ----------
async function openrouterComplete(
  model: string,
  messages: ChatMessage[],
  handlers?: LLMStreamHandlers,
  thinking: ThinkingLevel = "none"
): Promise<string> {
  // V23 — تدوير ذكي على كل المفاتيح (أمر المالك): لوج المفتاح اللي بعده
  // لو رجع 429/401/403/5xx، والمفتاح الفاشل بياخد cooldown بدل ما يتكرر.
  const { nextKey, coolDown, markHealthy } = await import("./keypool");
  const body: Record<string, unknown> = {
    model,
    messages,
    stream: true,
    temperature: 0.8,
  };
  // V26: جهد التفكير (reasoning.effort) للموديلات اللي بتدعم
  if (thinking !== "none") {
    body.reasoning = { effort: OR_REASONING_EFFORT[thinking] };
  }
    // V23 — المحاولة بمفتاح تاني لما المفتاح الحالي يقع (نفس جسم الطلب).
  const tried = new Set<string>();
  let res: Response | null = null;
  let lastErr = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    const key = nextKey(tried);
    if (!key) break;
    tried.add(key);
    const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
        "HTTP-Referer": "https://selena.example.com",
        "X-Title": "Selena Platform",
      },
      body: JSON.stringify(body),
      // V35 (§18): نفس المهلة الصارمة بتاعة مسار جيميني.
      signal: AbortSignal.timeout(180_000),
    });
    if (r.ok && r.body) { markHealthy(key); res = r; break; }
    const errText = await r.text().catch(() => "");
    lastErr = `OpenRouter ${r.status}: ${errText.slice(0, 300)}`;
    // مفتاح خلص رصيده/اترفض/السيرفر وقع → برّده وجرب اللي بعده.
    // 400/404 مش مشكلة مفتاح (طلب أو موديل غلط) → مفيش فايدة من مفتاح تاني.
    if (r.status === 429 || r.status === 401 || r.status === 403 || r.status >= 500) {
      coolDown(key);
      continue;
    }
    break;
  }
  if (!res || !res.body) {
    throw new Error(lastErr || "OpenRouter: no usable API key");
  }
  let full = "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  // V33 (إصلاح فجوة الإلغاء): نفس علاج جيميني — onDelta بره try/catch
  // الجتت المكسورة + أي رمي → قفل الـreader ورميها تاني للمحرك.
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let d = "";
        try {
          const j = JSON.parse(payload) as {
            choices?: { delta?: { content?: string } }[];
          };
          d = j.choices?.[0]?.delta?.content ?? "";
        } catch { /* skip */ }
        if (d) {
          full += d;
          handlers?.onDelta?.(d);
        }
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    throw err;
  }
  return full;
}


// ═══ ISO-MODELS (20261005) — مسار OpenAI المباشر (أمر المالك):
// «هبعت لك الـAPI بتاع جي بي تي... حاطط بتاع جي بي تي خلاص اتحط جي بي تي،
// حاطط حاجة من open router خلاص open router هيشتغل» — الكشف بالشكل:
//   openai/... أو gpt-*/o*/chatgpt* بلا سلاش → api.openai.com مباشرة
//   (OPENAI_API_KEY) · vendor/model → OpenRouter · أي فشل → سلسلة الصمود
//   (جيميناي → التدوير الذكي) زي ما هي.
export function isOpenAIDirectModel(model: string): boolean {
  const m = String(model || "").trim().toLowerCase();
  if (!m) return false;
  if (m.startsWith("openai/")) return true;
  if (m.includes("/")) return false;
  return /^(gpt|o[0-9]|chatgpt|omni|davinci|text-)/.test(m);
}

export function openAIModelId(model: string): string {
  return String(model || "").trim().replace(/^openai\//i, "");
}

// ═══ ROOYA-ONLY (أمر المالك 2026-10-19): «اعتمادي كله الوقتي علي رؤية
// بس» — بوابة llm.rooyai.com باشتراك شركات شهري ثابت (٢٠٠٠ج/شهر ·
// ٢٠٠ طلب/دقيقة · DeepSeek 4 Flash) — مش نظام كريديتز/رصيد فردي، فمفيش
// فحص رصيد يتحجب بيه أي مستخدم. معرّفات موديلات رؤية (من /v1/models
// الحقيقي) بتتثبت علي المزوّد "rooya" بدل الافتراضي القديم openrouter.
const ROOYA_MODEL_IDS = new Set([
  "s1-base-pro",
  "deepseek-v3.1",
  "deepseek-v3.2",
  "deepseek-v4-flash",
  "deepseek-v4-pro",
  "gemma-4-31b-it",
  "google/gemini-3-flash-preview",
  "google/gemini-3.1-flash-lite",
  "google/gemini-embedding-001",
  "gpt-4o-mini",
  "gpt-oss-120b",
  "llama-3.3-70b-versatile",
  "mimo-v2.5",
  "mimo-v2.5-pro",
  "minimax-m2.7",
  "moonshotai.kimi-k2.5",
  "moonshotai/kimi-k2.6",
  "nano-banana-2",
  "nano-banana-2-lite",
  "nano-banana-pro",
  "omni-flash",
  "qwen3.8-max",
  "rooyai-image",
  "veo-3.1-fast",
  "veo-3.1-lite",
  "veo-3.1-quality",
  "whisper-large-v3",
  "whisper-large-v3-turbo",
  "xai/grok-imagine-image",
]);

/** الموديل ده من كتالوج رؤية؟ (llm.rooyai.com) */
export function isRooyaModelId(model: string): boolean {
  return ROOYA_MODEL_IDS.has(String(model || "").trim().toLowerCase());
}

/**
 * تثبيت المزوّد الافتراضي لموديلات المنصة (أمر المالك):
 * جي بي تي مباشر → openai · موديل رؤية → rooya · غيره → openrouter.
 * (PROVIDER-PIN 2026-10-07 بيفضل نافذ لغير رؤية — نفس سببه الأصلي.)
 */
export function pinProviderFor(model: string): string {
  if (isOpenAIDirectModel(model)) return "openai";
  if (isRooyaModelId(model)) return "rooya";
  return "openrouter";
}

// ---------- prod: OpenAI direct (موديلات جي بي تي الرسمية) ----------
async function openaiComplete(
  model: string,
  messages: ChatMessage[],
  handlers?: LLMStreamHandlers,
  thinking: ThinkingLevel = "none"
): Promise<string> {
  const key = (process.env.OPENAI_API_KEY || "").trim();
  if (!key) throw new Error("OpenAI: no API key configured");
  const body: Record<string, unknown> = {
    model,
    messages,
    stream: true,
    temperature: 0.8,
  };
  if (thinking !== "none") {
    body.reasoning_effort = OR_REASONING_EFFORT[thinking];
  }
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify(body),
    // V35 (§18): نفس المهلة الصارمة بتاعة جيميني وأوبن راوتر.
    signal: AbortSignal.timeout(180_000),
  });
  if (!r.ok || !r.body) {
    const errText = await r.text().catch(() => "");
    throw new Error(`OpenAI ${r.status}: ${errText.slice(0, 300)}`);
  }
  let full = "";
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  // V33: نفس علاج الإلغاء — onDelta بره try/catch المكسورة.
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let d = "";
        try {
          const j = JSON.parse(payload) as {
            choices?: { delta?: { content?: string } }[];
          };
          d = j.choices?.[0]?.delta?.content ?? "";
        } catch { /* skip */ }
        if (d) {
          full += d;
          handlers?.onDelta?.(d);
        }
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    throw err;
  }
  return full;
}

// ---------- unified entry ----------
// سلسلة الصمود (أمر المالك: «لو فيه حاجة مش شغالة يتصرف ويصلحها»):
// Gemini flash → (429/5xx → إعادة محاولة) → سلسلة الموديلات المجانية
//
// ── FREEMODELS-2026-10-08 (أمر المالك: «زرار الموديلات المجانية + التدوير الذكي») ──
// سلسلة التدوير الذكي بقت **تُقرأ من ملف مولّد** كل يوم 12 بالليل:
//   ~/.hermes/free-rotation-chain.json — يسحبه سكانر models.dev + OpenRouter
//   ويرتّب الموديلات المجانية بالأولوية (مزوّدين عندنا مفاتيحهم + tools +
//   سياق كبير + reasoning). ده بيخلي السلسلة تتحدّث لوحدها مع كل فحص جديد.
interface FreeRotationEntry {
  id?: string;
  live?: boolean;
}

function loadFreeRotationChain(): string[] {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("fs") as typeof import("fs");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const os = require("os") as typeof import("os");
    const p = `${os.homedir()}/.hermes/free-rotation-chain.json`;
    const doc = JSON.parse(fs.readFileSync(p, "utf-8")) as {
      chain?: FreeRotationEntry[];
      liveCount?: number;
    };
    const entries = Array.isArray(doc.chain) ? doc.chain : [];
    // Once a live sweep exists, never try entries it marked dead. During the
    // initial scan-before-probe window there is no liveCount, so candidates are
    // still usable until the health-check writes its verdicts.
    const hasHealth = Number(doc.liveCount) > 0 && entries.some((e) => typeof e.live === "boolean");
    return entries
      .filter((e) => !hasHealth || e.live === true)
      .map((e) => String(e.id ?? ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

// Read the file at each fallback turn: the nightly scanner updates it without
// restarting selena-web. Apply the owner's enabled/preferred/excluded controls
// from Setting, then always start at rank #1 and walk down without cursor-skips.
async function freeFallbackChain(): Promise<string[]> {
  const entries = loadFreeRotationChain();
  if (!entries.length) return [];
  let settings: { enabled?: boolean; preferredModel?: string | null; excludedIds?: string[] } = {};
  try {
    const row = await db.setting.findUnique({ where: { key: "models.smartRotation" } });
    if (row?.value) settings = JSON.parse(row.value);
  } catch { /* defaults remain enabled and strongest-first */ }
  if (settings.enabled === false) return [];
  const excluded = new Set(Array.isArray(settings.excludedIds) ? settings.excludedIds : []);
  let selected = entries.filter((id) => !excluded.has(id));
  const preferred = settings.preferredModel;
  if (preferred && selected.includes(preferred)) {
    selected = [preferred, ...selected.filter((id) => id !== preferred)];
  }
  return selected;
}

async function freeProviderComplete(
  modelId: string,
  messages: ChatMessage[],
  handlers?: LLMStreamHandlers,
  thinking: ThinkingLevel = "none"
): Promise<string> {
  const slash = modelId.indexOf("/");
  if (slash < 1) throw new Error(`Free rotation: malformed model id ${modelId}`);
  const provider = modelId.slice(0, slash);
  const model = modelId.slice(slash + 1);
  if (provider === "openrouter") {
    return openrouterComplete(model, messages, handlers, thinking);
  }

  const routes: Record<string, { url: string; keyEnv?: string; keyless?: boolean; userAgent?: string }> = {
    nvidia: { url: "https://integrate.api.nvidia.com/v1/chat/completions", keyEnv: "NVIDIA_API_KEY" },
    zai: { url: "https://open.bigmodel.cn/api/paas/v4/chat/completions", keyEnv: "ZAI_API_KEY" },
    kilo: { url: "https://api.kilo.ai/api/gateway/chat/completions", keyless: true },
  };
  const route = routes[provider];
  if (!route) throw new Error(`Free rotation: unsupported provider ${provider}`);
  const key = route.keyEnv ? (process.env[route.keyEnv] ?? "").trim() : "";
  if (route.keyEnv && !key) throw new Error(`${provider}: ${route.keyEnv} unavailable in Selena Web environment`);

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  headers.Authorization = route.keyless ? "" : `Bearer ${key}`;
  if (route.userAgent) headers["User-Agent"] = route.userAgent;
  const body: Record<string, unknown> = { model, messages, stream: true, temperature: 0.8 };
  if (thinking !== "none") body.reasoning = { effort: OR_REASONING_EFFORT[thinking] };

  const res = await fetch(route.url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    throw new Error(`${provider} ${res.status}: ${text.slice(0, 260)}`);
  }
  let full = "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const j = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[] };
          const delta = j.choices?.[0]?.delta?.content ?? "";
          if (delta) {
            full += delta;
            handlers?.onDelta?.(delta);
          }
        } catch { /* skip non-JSON SSE lines */ }
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    throw err;
  }
  if (!full.trim()) throw new Error(`${provider}: empty completion`);
  return full;
}

async function tryFreeRotation(
  messages: ChatMessage[], handlers?: LLMStreamHandlers, thinking: ThinkingLevel = "none"
): Promise<string | null> {
  for (const candidate of await freeFallbackChain()) {
    try {
      const out = await freeProviderComplete(candidate, messages, handlers, thinking);
      if (out.trim()) return out;
    } catch (err) {
      if (isTurnCancelledError(err)) throw err;
      // Keep the original ranking: first error advances to the next weaker model.
    }
  }
  return null;
}

// (WORK-CREDIT-FALLBACK 2026-10-06 · أمر المالك) الموديل المدفوع رجّع «رصيد خلص»
// (402/credits/billing) → ننزل لسلسلة الموديلات المجانية تلقائيًا ونقول للمستخدم
// إنه اتّحوّل للمجاني. مجاني = أبطأ/أضعف بس بيحل في كتير من الأوقات.
const CREDIT_ERR_RE = /402|credit|billing|exhaust|insufficient|payment|power credit|requires credits|wallet|رصيد/i;
const FREE_SWITCH_NOTICE = "\n\n---\n🔻 **تم تحويلك للموديلات المجانية** — الموديلات المجانية أبطأ وأضعف شوية، بس بتحل في كتير من الأوقات.\n";

export async function llmComplete(
  opts: {
    messages: ChatMessage[];
    model?: string | null; // roster model id (null/"" = default gemini)
    useSearch?: boolean;
    thinking?: ThinkingLevel; // V26 — مستوى التفكير من زرار الصندوق
    handlers?: LLMStreamHandlers;
  }
): Promise<string> {
  const { messages, model, useSearch, handlers } = opts;
  const thinking: ThinkingLevel = opts.thinking ?? "none";
  // Jev = محرك قرارات System One (مش موديل شات على OpenRouter — ده سبب
  // الخطأ القديم) — بيتحول لقرار مطبوع من jevDecide في الوضعين
  if (model === "typesafe/jev") {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    const decision = await jevDecide(lastUser?.content ?? "قرار", []);
    const text =
      `**${decision.choice}**\n\n` +
      `الثقة: ${Math.round(decision.confidence * 100)}٪ · ${decision.reasoning}\n` +
      `(قرار Jev — System One · ${decision.mode === "typesafe-api" ? "typesafe.ai" : "وضع متوافق"})`;
    handlers?.onDelta?.(text);
    return text;
  }
  if (isProdBackend()) {
    if (model && model.startsWith("gemini")) {
      // D-gemini-429: a Gemini-model turn had NO fallback chain — same
      // model retries only — so a quota 429 escaped straight to the
      // user as [provider:quota]. Fall through to the free rotation
      // chain before failing (rotation failures are swallowed inside
      // tryFreeRotation; the original error is rethrown when it
      // returns null, so behaviour is unchanged when nothing is alive).
      try {
        return await withRetry(() => geminiComplete(messages, handlers, useSearch, thinking));
      } catch (err) {
        if (isTurnCancelledError(err)) throw err;
        const rotated = await tryFreeRotation(messages, handlers, thinking);
        if (rotated) return rotated;
        throw err;
      }
    }
    if (model && /^(nvidia|zai|kilo)\//i.test(model)) {
      try {
        const out = await freeProviderComplete(model, messages, handlers, thinking);
        if (out.trim()) return out;
        throw new Error("empty completion");
      } catch (err) {
        if (isTurnCancelledError(err)) throw err;
        const rotated = await tryFreeRotation(messages, handlers, thinking);
        if (rotated) return rotated;
        return withRetry(() => geminiComplete(messages, handlers, useSearch, thinking));
      }
    }
    if (model && isOpenAIDirectModel(model)) {
      // ISO-MODELS: موديلات OpenAI المباشرة — والفولباك سلسلة سيلينا
      // (جيميناي → التدوير الذكي) لو المفتاح ناقص أو الموديل رفض.
      try {
        const out = await openaiComplete(openAIModelId(model), messages, handlers, thinking);
        if (out.trim()) return out;
        throw new Error("empty completion");
      } catch (err) {
        if (isTurnCancelledError(err)) throw err;
        try {
          return await withRetry(() => geminiComplete(messages, handlers, useSearch, thinking));
        } catch {
          const rotated = await tryFreeRotation(messages, handlers, thinking);
          if (rotated) return rotated;
          throw err;
        }
      }
    }
    if (model) {
      // roster model → OpenRouter (مع الصمود: لو الموديل غلط/محجوب نرجع
      // لسلسلة سيلينا الافتراضية بدل ما الدور يفشل كله)
      try {
        const openRouterModel = model.startsWith("openrouter/") ? model.slice("openrouter/".length) : model;
        const out = await openrouterComplete(openRouterModel, messages, handlers, thinking);
        if (out.trim()) return out;
        throw new Error("empty completion");
      } catch (err) {
        // V33 — الإلغاء مش خطأ موديل: مفيش fallback لطلب إلغاء المستخدم
        if (isTurnCancelledError(err)) throw err;
        const msg = (err as Error).message ?? "";
        // (WORK-CREDIT-FALLBACK) رصيد الموديل المدفوع خلص → سلسلة المجاني + إشعار
        if (CREDIT_ERR_RE.test(msg)) {
          const rotated = await tryFreeRotation(messages, handlers, thinking);
          if (rotated) return rotated;
          try {
            return (await withRetry(() => geminiComplete(messages, handlers, useSearch, thinking)));
          } catch { throw err; }
        }
        // V33 — «empty completion» بقى قابل للاستعادة: الإنتاج أثبت إن ردًا
        // فاضيًا من الموديل الأساسي كان بيقفل الدور كله من غير fallback
        if (/not a valid model|404|429|rate|quota|timeout|502|503|ECONN|context length|too many tokens|maximum context|401|unauthorized|user not found|invalid api key|api key not valid|empty completion|empty response|no content/i.test(msg)) {
          try {
            return await withRetry(() => geminiComplete(messages, handlers, useSearch, thinking));
          } catch {
          const rotated = await tryFreeRotation(messages, handlers, thinking);
          if (rotated) return rotated;
            throw err;
          }
        }
        throw err;
      }
    }
    // default: Gemini flash → سلسلة الموديلات المجانية → محاولة أخيرة
    try {
      return await withRetry(() => geminiComplete(messages, handlers, useSearch, thinking));
    } catch (err) {
      // V33 — الإلغاء مش خطأ موديل: مفيش fallback لطلب إلغاء المستخدم
      if (isTurnCancelledError(err)) throw err;
      const msg = (err as Error).message ?? "";
      // (WORK-CREDIT-FALLBACK) رصيد خلص في المسار الافتراضي → المجاني + إشعار
      if (CREDIT_ERR_RE.test(msg)) {
          const rotated = await tryFreeRotation(messages, handlers, thinking);
          if (rotated) return rotated;
      }
      // V33 — نفس الاستعادة للمسار الجيميني: رد فاضي بعد المحاولات →
      // سلسلة الموديلات المجانية بدل فشل الدور كله
      if (/429|quota|rate|timeout|503|502|ECONN|401|unauthorized|user not found|empty completion|empty response|no content/i.test(msg)) {
          const rotated = await tryFreeRotation(messages, handlers, thinking);
          if (rotated) return rotated;
        // D-gemini-429: last resort is one more Gemini attempt — but
        // NOT on a DAILY-quota 429 (free tier 20/day; the Nov 16
        // instance said "retry in 10h49m"). Retrying the same exhausted
        // quota cannot succeed inside this turn; fail honestly with
        // the original error instead of burning another call on it.
        // Transient 429s (per-minute bursts) still get the retry,
        // because those limits recover fast.
        if (isDailyQuotaError(msg)) throw err;
        // last resort: one more Gemini attempt (limits recover fast)
        return withRetry(() => geminiComplete(messages, handlers, useSearch, thinking), 1, 0);
      }
      throw err;
    }
  }
  // preview mode — everything through the sandbox SDK
  return previewComplete(messages, handlers, thinking);
}

/** V26: هل الخطأ سببه نفاد السياق؟ (بتستخدمه سلسلة الموديلات في المحرك —
 * لو موديل وقف بسبب السياق، التاني يكمل مكانه فورًا) */
export function isContextOverflowError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /context length|too many tokens|maximum context|context window|exceeds.*context|input.*too long|prompt is too long|413|400:.*tokens/i.test(msg);
}

async function withRetry(fn: () => Promise<string>, attempts = 2, delayMs = 2500): Promise<string> {
  let lastErr: Error | null = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const out = await fn();
      if (out.trim()) return out;
      throw new Error("empty completion");
    } catch (err) {
      lastErr = err as Error;
      // V33 — إلغاء الدور (رمي من onDelta) عمره ما يت retry
      if (isTurnCancelledError(err)) throw err;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr ?? new Error("retry exhausted");
}

// ---------- Jev (System One — قرارات مطبوعة) ----------
// أمر المالك: «تاكد ان نموذج Jev شغال لانه كان بيجب ليا خطا» — الخطأ كان
// «typesafe/jev is not a valid model ID» لأن Jev مش متاح على OpenRouter؛
// الـAPI الحقيقي: POST https://api.typesafe.ai/v1/systemone (مفتاح
// TYPESAFE_API_KEY — early access). المسار المزدوج: API حقيقي لو المفتاح
// موجود + محرك قرارات محلي Jev-compatible (صمود — عمرك ما يفشل).
export interface JevDecision {
  choice: string;
  confidence: number;
  reasoning: string;
  mode: "typesafe-api" | "local-jev";
}

async function typesafeSystemOne(
  question: string,
  options: string[]
): Promise<{ choice: string; confidence: number } | null> {
  const key = process.env.TYPESAFE_API_KEY || "";
  if (!key) return null;
  try {
    const res = await fetch("https://api.typesafe.ai/v1/systemone", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: "jev-latest",
        type: "choice",
        instructions: question.slice(0, 4000),
        criteria: Object.fromEntries(options.slice(0, 12).map((o) => [o.slice(0, 60), o.slice(0, 200)])),
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      choice?: string; confidence?: number; probability?: number; selected?: string;
    };
    const choice = j.choice ?? j.selected ?? "";
    const conf = Number(j.confidence ?? j.probability ?? 0);
    if (choice) return { choice, confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : 0.8 };
    return null;
  } catch {
    return null;
  }
}

export async function jevDecide(
  question: string,
  options: string[] = []
): Promise<JevDecision> {
  // 1) الـAPI الحقيقي لو المفتاح موجود
  const viaApi = await typesafeSystemOne(question, options);
  if (viaApi) {
    return {
      choice: viaApi.choice,
      confidence: viaApi.confidence,
      reasoning: "قرار System One من Jev (typesafe.ai) بمخرجات مطبوعة.",
      mode: "typesafe-api",
    };
  }
  // 2) محرك Jev المحلي: برومت قرار مطبوع JSON على سلسلة سيلينا —
  // قرار + ثقة + تبرير مختصر (زي فلسفة Jev: مفيش نص زايد، قرار بس)
  const system = `إنتِ "Jev" — محرك قرارات System One. بترجّع قرار مطبوع بس: مفيش نص زايد ولا مقدمات.
رد بـ JSON واحد بالشكل ده بالظبط وبدون أي حاجة تانية:
{"choice":"القرار/الاختيار في سطر واحد","confidence":0.0-1.0,"reasoning":"تبرير في سطر واحد"}
لو فيه خيارات محددة اختار منهم، ولو مفيش اختر القرار الأمثل من السؤال نفسه. الثقة = تقديرك الحقيقي لليقين.`;
  const opts = options.length
    ? `\nالخيارات المتاحة: ${options.map((o, i) => `${i + 1}. ${o}`).join(" | ")}`
    : "";
  let raw = "";
  if (isProdBackend()) {
    raw = await llmComplete({
      messages: [
        { role: "system", content: system },
        { role: "user", content: `${question}${opts}` },
      ],
    });
  } else {
    raw = await previewComplete([
      { role: "system", content: system },
      { role: "user", content: `${question}${opts}` },
    ]);
  }
  const match = raw.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const j = JSON.parse(match[0]) as { choice?: string; confidence?: number; reasoning?: string };
      if (j.choice) {
        return {
          choice: String(j.choice).slice(0, 500),
          confidence: Number.isFinite(Number(j.confidence)) ? Math.min(1, Math.max(0, Number(j.confidence))) : 0.7,
          reasoning: String(j.reasoning ?? "").slice(0, 300) || "قرار Jev-compatible.",
          mode: "local-jev",
        };
      }
    } catch { /* fall through */ }
  }
  // 3) الصمود الأخير: القرار الخام كنص
  return {
    choice: raw.split("[[")[0].trim().slice(0, 500) || "محتاج تفاصيل أكتر عشان أقرر",
    confidence: 0.5,
    reasoning: "رد مباشر بدون قالب.",
    mode: "local-jev",
  };
}

// ---------- image generation ----------
export async function generateImage(
  prompt: string,
  size = "1024x1024",
  cookie?: string
): Promise<{ base64: string; mime: string; provider: string }> {
  if (isProdBackend()) {
    // 1) the platform's real studio pipeline (zhipu cogview + retries)
    try {
      return await studioImage(prompt, size, cookie);
    } catch { /* fall through */ }
    // 2) Gemini image (works when the key has image quota)
    try {
      return await geminiImage(prompt);
    } catch { /* fall through */ }
    // 3) zhipu direct (best effort)
    try {
      return await zhipuImage(prompt, size);
    } catch { /* fall through */ }
    throw new Error("توليد الصورة فشل من كل المزودين — جرّب وصف مختلف");
  }
  // preview mode
  const client = await getZAI();
  const r = await (client as unknown as {
    images: { generations: { create: (a: { prompt: string; size: string }) => Promise<{ data?: { base64?: string; b64_json?: string }[] }> } };
  }).images.generations.create({ prompt, size });
  const b64 = r.data?.[0]?.base64 ?? r.data?.[0]?.b64_json ?? "";
  if (!b64) throw new Error("توليد الصورة رجّع فاضي");
  return { base64: b64, mime: "image/png", provider: "zai" };
}

// studio pipeline via the dashboard backend (internal token)
async function studioImage(prompt: string, size: string, cookie?: string): Promise<{ base64: string; mime: string; provider: string }> {
  const base = process.env.SELENA_API_BASE || "http://127.0.0.1:8000";
  const headers = (): Record<string, string> => ({
    "Content-Type": "application/json",
    ...(process.env.SELENA_DASHBOARD_TOKEN
      ? { Authorization: `Bearer ${process.env.SELENA_DASHBOARD_TOKEN}` }
      : {}),
    ...(cookie ? { cookie } : {}),
  });
  let res = await fetch(`${base}/api/studio/image`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ prompt, size }),
    signal: AbortSignal.timeout(90000),
  });
  let j = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; reason?: string };
  // zhipu's content filter rejects some Arabic prompts → translate & retry once
  if (!res.ok || !j.ok) {
    const translated = await llmComplete({
      messages: [
        { role: "system", content: "ترجم الوصف ده لإنجليزي وصفي مختصر للصورة. رد بالإنجليزي فقط بدون أي شرح." },
        { role: "user", content: prompt },
      ],
    }).catch(() => "");
    const clean = translated.split("[[")[0].replace(/["\n]/g, " ").trim();
    if (clean && clean !== prompt) {
      res = await fetch(`${base}/api/studio/image`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ prompt: clean, size }),
        signal: AbortSignal.timeout(90000),
      });
      j = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; reason?: string };
    }
  }
  if (res.ok && j.ok && j.url) {
    const imgRes = await fetch(`${base}${j.url}`, {
      headers: {
        ...(process.env.SELENA_DASHBOARD_TOKEN
          ? { Authorization: `Bearer ${process.env.SELENA_DASHBOARD_TOKEN}` }
          : {}),
        ...(cookie ? { cookie } : {}),
      },
      signal: AbortSignal.timeout(30000),
    });
    if (imgRes.ok) {
      const buf = Buffer.from(await imgRes.arrayBuffer());
      if (buf.length > 100) {
        return { base64: buf.toString("base64"), mime: imgRes.headers.get("content-type") || "image/png", provider: "studio-zhipu" };
      }
    }
  }
  throw new Error(j.reason ?? "استوديو الصور فشل");
}

async function geminiImage(prompt: string): Promise<{ base64: string; mime: string; provider: string }> {
  const model = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";
  const res = await fetch(
    `${GEMINI_BASE}/models/${model}:generateContent?key=${geminiKey()}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
      }),
    }
  );
  if (!res.ok) throw new Error(`Gemini image ${res.status}`);
  const j = (await res.json()) as {
    candidates?: {
      content?: { parts?: { inlineData?: { data?: string; mimeType?: string }; inline_data?: { data?: string; mime_type?: string } }[] };
    }[];
  };
  const parts = j.candidates?.[0]?.content?.parts ?? [];
  for (const p of parts) {
    const b64 = p.inlineData?.data ?? p.inline_data?.data;
    const mime = p.inlineData?.mimeType ?? p.inline_data?.mime_type ?? "image/png";
    if (b64) return { base64: b64, mime, provider: "gemini" };
  }
  throw new Error("Gemini image returned no image");
}

async function zhipuImage(prompt: string, size: string): Promise<{ base64: string; mime: string; provider: string }> {
  const zk = process.env.ZHIPUAI_API_KEY;
  if (!zk) throw new Error("ZHIPUAI_API_KEY missing");
  const zr = await fetch("https://open.bigmodel.cn/api/paas/v4/images/generations", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${zk}` },
    body: JSON.stringify({ model: "cogview-3-flash", prompt, size }),
    signal: AbortSignal.timeout(45000),
  });
  if (!zr.ok) throw new Error(`zhipu ${zr.status}`);
  const zj = (await zr.json()) as { data?: { url?: string }[] };
  const url = zj.data?.[0]?.url;
  if (!url) throw new Error("zhipu returned no url");
  const img = await fetch(url, { signal: AbortSignal.timeout(30000) });
  const buf = Buffer.from(await img.arrayBuffer());
  return { base64: buf.toString("base64"), mime: "image/png", provider: "zhipu" };
}

// ---------- web search ----------
export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export async function webSearch(query: string, num = 6): Promise<SearchResult[]> {
  if (isProdBackend()) {
    // 1) DuckDuckGo lite — free, no key, works from the server
    try {
      const ddg = await ddgSearch(query, num);
      if (ddg.length) return ddg;
    } catch { /* fall through */ }
    // 2) Gemini google-search grounding (when quota allows)
    const model = process.env.GEMINI_CHAT_MODEL || "gemini-3.6-flash";
    const res = await fetch(
      `${GEMINI_BASE}/models/${model}:generateContent?key=${geminiKey()}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: `ابحث في الإنترنت عن: ${query}\nرجّع النتائج كـ JSON فقط بالشكل: [{"title":"...","url":"...","snippet":"..."}] — أقصى ${num} نتائج حقيقية من البحث.`,
                },
              ],
            },
          ],
          tools: [{ google_search: {} }],
        }),
      }
    );
    if (res.ok) {
      const j = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = (j.candidates?.[0]?.content?.parts ?? [])
        .map((p) => p.text ?? "")
        .join("");
      const match = text.match(/\[[\s\S]*\]/);
      if (match) {
        try {
          const parsed = JSON.parse(match[0]) as SearchResult[];
          const clean = parsed.filter((r) => r.url && r.title).slice(0, num);
          if (clean.length) return clean;
        } catch { /* fall through */ }
      }
      // grounding returned text but not JSON → return as single result
      if (text.trim()) {
        return [{ title: `نتائج البحث: ${query}`, url: "", snippet: text.slice(0, 1500) }];
      }
    }
    throw new Error("البحث فشل");
  }
  // preview mode — z-ai web search function
  const client = await getZAI();
  const r = await (client as unknown as {
    functions: { invoke: (name: string, args: Record<string, unknown>) => Promise<unknown> };
  }).functions.invoke("web_search", { query, num });
  const arr = Array.isArray(r) ? r : ((r as { results?: unknown[] })?.results ?? []);
  return (arr as Record<string, unknown>[]).slice(0, num).map((x) => ({
    title: String(x.title ?? x.name ?? ""),
    url: String(x.url ?? x.link ?? ""),
    snippet: String(x.snippet ?? x.description ?? x.content ?? ""),
  }));
}

// DuckDuckGo lite HTML search — the production search backend
async function ddgSearch(query: string, num: number): Promise<SearchResult[]> {
  const res = await fetch(
    `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
    {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36",
        "Accept-Language": "ar,en;q=0.9",
      },
      signal: AbortSignal.timeout(15000),
    }
  );
  if (!res.ok) throw new Error(`ddg ${res.status}`);
  const html = await res.text();
  const strip = (t: string) =>
    t.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'")
      .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
      .replace(/\s+/g, " ").trim();
  const linkRe = /<a[^>]*href="([^"]+)"[^>]*class='result-link'[^>]*>([\s\S]*?)<\/a>/g;
  const snipRe = /class='result-snippet'>([\s\S]*?)<\/td>/g;
  const links: { url: string; title: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(html))) {
    let url = m[1];
    // decode the uddg= redirect wrapper
    const uddg = url.match(/[?&]uddg=([^&]+)/);
    if (uddg) url = decodeURIComponent(uddg[1]);
    if (!/^https?:\/\//.test(url)) continue;
    links.push({ url, title: strip(m[2]) });
  }
  const snips: string[] = [];
  while ((m = snipRe.exec(html))) snips.push(strip(m[1]));
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < links.length && out.length < num; i++) {
    if (!links[i].title || seen.has(links[i].url)) continue;
    seen.add(links[i].url);
    out.push({ title: links[i].title, url: links[i].url, snippet: snips[i] ?? "" });
  }
  return out;
}

// ---------- web read (browser tool — server side) ----------
export async function webRead(
  url: string
): Promise<{ url: string; title: string; text: string; links: string[] }> {
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36",
      "Accept-Language": "ar,en;q=0.9",
    },
    signal: AbortSignal.timeout(20000),
    redirect: "follow",
  });
  const ct = res.headers.get("content-type") || "";
  if (!res.ok) throw new Error(`الصفحة رجعت ${res.status}`);
  let text = "";
  if (ct.includes("text/html") || ct.includes("application/xhtml")) {
    const html = await res.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    // strip scripts/styles → tags → entities → collapse
    text = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*\n+/g, "\n")
      .trim();
    const links = [...html.matchAll(/href="(https?:\/\/[^"]+)"/g)]
      .map((m) => m[1])
      .filter((l, i, a) => a.indexOf(l) === i)
      .slice(0, 40);
    return {
      url,
      title: titleMatch?.[1]?.trim() ?? url,
      text: text.slice(0, 20000),
      links,
    };
  }
  // non-HTML (json/text/pdf-ish) → raw text
  text = (await res.text()).slice(0, 20000);
  return { url, title: url, text, links: [] };
}
