// ═══════════════════════════════════════════════════════════════════
// كتالوج OpenRouter (أمر المالك V24): «تظهرلي كل الموديلات بتاعة
// OpenRouter وأعمل تيست بسيط، لاقيه شغال أم حطه، مش شغال فلعب من
// عنده… أي موديل أحطه في الشات أو أي موديل أحطه في الشغل»
// — كتالوج عام (بلا مفتاح) + تيست حقيقي بالمفتاح + موديلات مخصصة
// بتتحفظ في جدول Setting (للمالك/الأدمن بس).
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import type { RosterModel } from "./types";

const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
const OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
const CATALOG_TTL_MS = 10 * 60 * 1000;

export interface CatalogModel {
  id: string;
  name: string;
  provider: string;
  contextLength: number;
  inputCost: string; // $/M
  outputCost: string; // $/M
  free: boolean;
  modalities: string[];
  outputModalities: string[];
  description: string;
}

// ─── كاش الكتالوج في الذاكرة ──────────────────────────────────────
interface CatalogCache {
  at: number;
  models: CatalogModel[];
}
let catalogCache: CatalogCache | null = null;

function fmtCost(perToken: number | undefined | null): string {
  if (perToken == null || !Number.isFinite(perToken)) return "—";
  const perM = perToken * 1_000_000;
  if (perM === 0) return "مجاني";
  if (perM < 0.01) return `$${perM.toFixed(4)}/M`;
  return `$${perM.toFixed(2)}/M`;
}

export async function fetchCatalog(force = false): Promise<CatalogModel[]> {
  if (!force && catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) {
    return catalogCache.models;
  }
  const res = await fetch(OPENROUTER_MODELS_URL, {
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`OpenRouter ${res.status}`);
  const j = (await res.json()) as {
    data?: {
      id?: string;
      name?: string;
      context_length?: number;
      pricing?: { prompt?: string; completion?: string };
      architecture?: {
        modality?: string;
        input_modalities?: string[];
        output_modalities?: string[];
      };
      description?: string;
      top_provider?: { max_completion_tokens?: number | null };
    }[];
  };
  const models: CatalogModel[] = (j.data ?? [])
    .filter((m) => typeof m.id === "string" && m.id)
    .map((m) => {
      const promptCost = Number(m.pricing?.prompt ?? NaN);
      const completionCost = Number(m.pricing?.completion ?? NaN);
      const mods = m.architecture?.input_modalities ?? [];
      const outMods = m.architecture?.output_modalities ?? [];
      return {
        id: String(m.id),
        name: String(m.name ?? m.id),
        provider: String(m.id).split("/")[0] ?? "—",
        contextLength: Number(m.context_length ?? 0),
        inputCost: fmtCost(promptCost),
        outputCost: fmtCost(completionCost),
        free: promptCost === 0 && completionCost === 0,
        modalities: mods.map(String),
        outputModalities: outMods.map(String),
        description: String(m.description ?? "").slice(0, 160),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  catalogCache = { at: Date.now(), models };
  return models;
}

// ─── تيست موديل (المالك: «لاقيه شغال أم حطه») ─────────────────────
export interface ModelTestResult {
  ok: boolean;
  latencyMs: number;
  reply: string;
  mode: "openrouter" | "preview";
  error?: string;
}

// تشخيص عربي واضح لأخطاء OpenRouter — المالك بيقول «ليه بيفشل رغم إن
// معايا فلوس» فلازم السبب الحقيقي يوصل مش رمز HTTP بس.
function classifyOpenRouterError(status: number, body: string): string {
  const short = body.replace(/\s+/g, " ").slice(0, 220);
  if (/not a valid model|no endpoints found|does not exist|model not found/i.test(short)) {
    return "الموديل مش موجود على OpenRouter — الـID غلط أو اتقاعد من الخدمة";
  }
  switch (status) {
    case 401:
      return "مفتاح OpenRouter غلط أو منتهي";
    case 402:
      return "مفيش رصيد كافي في حساب OpenRouter — اشحن الرصيد";
    case 403:
      return `الموديل محجوب عن الحساب ده (مودراشن/صلاحيات) — ${short}`;
    case 404:
      return `الموديل مش موجود — ${short}`;
    case 408:
      return "الموديل اتأخر في الرد (timeout) — جرّب تاني";
    case 429:
      return "الزحمة على الموديل (rate limit) — جرّب بعد شوية أو ثبّت موديل بديل";
    case 502:
    case 503:
      return "المزود بتاع الموديل واقع مؤقتًا — جرّب تاني أو اختار provider تاني للموديل";
    default:
      return short || `خطأ HTTP ${status}`;
  }
}

export async function testModel(modelId: string): Promise<ModelTestResult> {
  const startedAt = Date.now();
  const key = process.env.OPENROUTER_API_KEY || "";
  if (key) {
    try {
      // إصلاح V25: max_tokens كان ١٦ — موديلات التفكير (deepseek/qwen/o-سلسلة)
      // بتاكل الـ١٦ توكن كلهم في reasoning وترجع content فاضي → «فشل» غلط
      // رغم إن الحساب سليم. ٥١٢ توكن كفاية للموديلات دي + الرد القصير.
      const res = await fetch(OPENROUTER_CHAT_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: modelId,
          max_tokens: 512,
          messages: [{ role: "user", content: "رد بكلمة واحدة: تم" }],
        }),
        signal: AbortSignal.timeout(35000),
      });
      const latencyMs = Date.now() - startedAt;
      const text = await res.text();
      if (!res.ok) {
        return {
          ok: false,
          latencyMs,
          reply: "",
          mode: "openrouter",
          error: classifyOpenRouterError(res.status, text),
        };
      }
      const j = JSON.parse(text) as {
        choices?: { message?: { content?: string; reasoning?: string }; finish_reason?: string }[];
        usage?: { completion_tokens?: number };
      };
      const reply = String(j.choices?.[0]?.message?.content ?? "").trim();
      // 200 بس فاضي: الموديل رجع تفكير بس (reasoning) من غير رد نصي
      if (!reply) {
        const reasoningLen = String(j.choices?.[0]?.message?.reasoning ?? "").length;
        return {
          ok: false,
          latencyMs,
          reply: "",
          mode: "openrouter",
          error: reasoningLen
            ? "الموديل رجع تفكير داخلي بس من غير رد نصي — مش مناسب للشات"
            : "الموديل رجع رد فاضي",
        };
      }
      return {
        ok: true,
        latencyMs,
        reply: reply.slice(0, 120),
        mode: "openrouter",
      };
    } catch (err) {
      const msg = (err as Error).message ?? "";
      const latencyMs = Date.now() - startedAt;
      return {
        ok: false,
        latencyMs,
        reply: "",
        mode: "openrouter",
        error: /timeout|abort/i.test(msg)
          ? "الموديل اتأخر أكتر من ٣٥ ثانية في الرد"
          : msg.slice(0, 200) || "فشل غير معروف",
      };
    }
  }
  // المعاينة (سندبوكس من غير مفتاح): التسليم بيتحقق إن الموديل موجود
  // في كتالوج OpenRouter نفسه (ID سليم) وإن طبقة الرد عندنا شغالة.
  try {
    const cat = await fetchCatalog();
    const found = cat.find((m) => m.id === modelId);
    if (!found) {
      return { ok: false, latencyMs: 0, reply: "", mode: "preview", error: "الموديل مش موجود في كتالوج OpenRouter" };
    }
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      reply: `معاينة — الموديل موجود في OpenRouter (${found.contextLength.toLocaleString("en")} توكن سياق). التيست الحقي بالمفتاح بيتنفذ على الإنتاج.`,
      mode: "preview",
    };
  } catch (err) {
    return { ok: false, latencyMs: 0, reply: "", mode: "preview", error: (err as Error).message ?? "فشل جلب الكتالوج" };
  }
}

// ─── كتالوج NVIDIA الحي (PARITY-B4-FIX 20261002) ──────────────────────
// شكوى المالك: «موديلات nvidia بردو وهي ايضا غير منطقي» — صف المزوّد في
// كتالوج هيرمس curated (66) بينما الـAPI الحي بيرجع القايمة الكاملة
// (~81). الجلب بسوبر أدمن فقط (العرض) — كاش ١٠ دقايق + فشل هادئ (الصف
// بيفضل زي ما هو).
const NVIDIA_MODELS_URL = "https://integrate.api.nvidia.com/v1/models";
const NVIDIA_TTL_MS = 10 * 60 * 1000;

let nvidiaCache: { at: number; models: string[] } | null = null;

export async function fetchNvidiaModels(): Promise<string[]> {
  if (nvidiaCache && Date.now() - nvidiaCache.at < NVIDIA_TTL_MS) {
    return nvidiaCache.models;
  }
  const key = process.env.NVIDIA_API_KEY || "";
  try {
    const res = await fetch(NVIDIA_MODELS_URL, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`NVIDIA ${res.status}`);
    const j = (await res.json()) as { data?: { id?: string }[] };
    const models = (j.data ?? [])
      .map((m) => String(m.id ?? "").trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    nvidiaCache = { at: Date.now(), models };
    return models;
  } catch {
    // فشل الجلب → النسخة القديمة أحسن من لا شيء
    return nvidiaCache?.models ?? [];
  }
}

// ─── الموديلات المخصصة (بتتحفظ — للمالك بس) ──────────────────────
export interface CustomModel extends RosterModel {
  addedAt?: string;
  tested?: boolean;
}

const CUSTOM_KEY = "models.custom";

export async function getCustomModels(): Promise<CustomModel[]> {
  const row = await db.setting.findUnique({ where: { key: CUSTOM_KEY } }).catch(() => null);
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value) as Record<string, unknown>[];
    return parsed
      .filter((m) => typeof m.id === "string" && m.id)
      .map((m) => ({
        id: String(m.id),
        key: String(m.key ?? m.id),
        name: String(m.name ?? m.id),
        provider: String(m.provider ?? "OpenRouter"),
        contextWindow: String(m.contextWindow ?? "—"),
        inputCost: String(m.inputCost ?? "—"),
        outputCost: String(m.outputCost ?? "—"),
        roleAr: String(m.roleAr ?? "موديل مضاف من كتالوج OpenRouter"),
        must: false,
        badge: "new" as const,
        paidOnly: false,
        addedAt: typeof m.addedAt === "string" ? m.addedAt : undefined,
        tested: Boolean(m.tested),
      }));
  } catch {
    return [];
  }
}

export async function addCustomModel(model: {
  id: string;
  name?: string;
  provider?: string;
  contextWindow?: string;
  inputCost?: string;
  outputCost?: string;
  tested?: boolean;
}): Promise<CustomModel[]> {
  const list = await getCustomModels();
  const id = model.id.trim().slice(0, 160);
  if (!id) throw new Error("ID الموديل فاضي");
  if (!list.some((m) => m.id === id)) {
    list.push({
      id,
      key: id.split("/").pop()?.slice(0, 40) || id,
      name: (model.name || id.split("/").pop() || id).slice(0, 80),
      provider: model.provider || id.split("/")[0] || "OpenRouter",
      contextWindow: model.contextWindow || "—",
      inputCost: model.inputCost || "—",
      outputCost: model.outputCost || "—",
      roleAr: "موديل مضاف من كتالوج OpenRouter",
      must: false,
      badge: "new",
      paidOnly: false,
      addedAt: new Date().toISOString(),
      tested: Boolean(model.tested),
    });
    await db.setting.upsert({
      where: { key: CUSTOM_KEY },
      update: { value: JSON.stringify(list) },
      create: { key: CUSTOM_KEY, value: JSON.stringify(list) },
    });
  }
  return list;
}

export async function removeCustomModel(id: string): Promise<CustomModel[]> {
  const list = (await getCustomModels()).filter((m) => m.id !== id);
  await db.setting.upsert({
    where: { key: CUSTOM_KEY },
    update: { value: JSON.stringify(list) },
    create: { key: CUSTOM_KEY, value: JSON.stringify(list) },
  });
  return list;
}

// ─── MoA (خلطة الوكلاء) — المالك بيغيرها بنفسه ────────────────────
export interface MoaConfig {
  enabled: boolean;
  planner: string | null; // null = سلسلة سيلينا الافتراضية
  executor: string | null;
  verifier: string | null;
}

export const DEFAULT_MOA: MoaConfig = { enabled: true, planner: null, executor: null, verifier: null };

const MOA_KEY = "moa.config";

export async function getMoaConfig(): Promise<MoaConfig> {
  const row = await db.setting.findUnique({ where: { key: MOA_KEY } }).catch(() => null);
  if (!row?.value) return DEFAULT_MOA;
  try {
    const parsed = JSON.parse(row.value) as Partial<MoaConfig>;
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : true,
      planner: typeof parsed.planner === "string" ? parsed.planner : null,
      executor: typeof parsed.executor === "string" ? parsed.executor : null,
      verifier: typeof parsed.verifier === "string" ? parsed.verifier : null,
    };
  } catch {
    return DEFAULT_MOA;
  }
}

export async function saveMoaConfig(patch: Partial<MoaConfig>): Promise<MoaConfig> {
  const current = await getMoaConfig();
  const next: MoaConfig = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    planner: patch.planner === undefined ? current.planner : patch.planner === null ? null : String(patch.planner).slice(0, 160),
    executor: patch.executor === undefined ? current.executor : patch.executor === null ? null : String(patch.executor).slice(0, 160),
    verifier: patch.verifier === undefined ? current.verifier : patch.verifier === null ? null : String(patch.verifier).slice(0, 160),
  };
  await db.setting.upsert({
    where: { key: MOA_KEY },
    update: { value: JSON.stringify(next) },
    create: { key: MOA_KEY, value: JSON.stringify(next) },
  });
  return next;
}
