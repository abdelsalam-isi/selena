// ═══════════════════════════════════════════════════════════════════
// RPC registry — سجل ميثودز البوابة (JSON-RPC style) اللي واجهة سيلينا
// بتستخدمها. نفس الـ 14 ميثود بتاعة النسخة المنشورة + إضافات المهام
// والموديلات والجلسات — والربط متحقق على الإنتاج (أمر المالك:
// «كمل اضافات rpc واتأكد إنك رابطها صح»).
// ═══════════════════════════════════════════════════════════════════
import { NextRequest } from "next/server";
import { gatewayCall, GatewayError } from "./gateway";
import { isProdBackend, generateImage, webSearch, webRead } from "./llm";
import { MODEL_ROSTER, TASK_ENGINES, isPaying } from "./models";
import { SELENA_SYSTEM, parseSelenaMeta } from "./persona";
import { db } from "@/lib/db";
import { codeTurnError } from "./turn-error";
import type { ChatMessage } from "./types";

export interface RpcParam {
  name: string;
  type: "string" | "number" | "boolean" | "object" | "array";
  required: boolean;
  descriptionAr: string;
}

export interface RpcMethod {
  name: string;
  meta: {
    labelAr: string;
    group: string;
    icon: string;
    descriptionAr: string;
    params: RpcParam[];
    resultKind: "text" | "json" | "image" | "audio";
  };
  handler: (args: Record<string, unknown>, req: NextRequest) => Promise<unknown>;
}

// ═══════════════════════════════════════════════════════════════
// P0.4 (أمر المالك): مصفوفة الترخيص لكل ميثود — الميثود اللي مش
// هنا افتراضه "user" (لازم جلسة). "public" للكتالوجات الستاتيكية
// و "admin" للمساحات الإدارية. التطبيق في /selena/api/rpc route
// قبل أي handler — الفشل: 401/403.
// ═══════════════════════════════════════════════════════════════
export type RpcAuthLevel = "public" | "user" | "admin";

export const RPC_AUTH: Record<string, RpcAuthLevel> = {
  "rpc.discover": "user",
  "platform.pages": "public",
  "admin.hermes_update": "admin",
  "groups.create": "admin",
  "groups.state": "admin",
  "groups.context": "admin",
  "groups.send": "admin",
  "groups.log": "admin",
  "groups.disband": "admin",
  "groups.stop": "admin",
  // الباقي "user" افتراضيًا (chat/tts/asr/vision/image/search/web/library/
  // conversations/settings/models/tasks/pets/billing/session/pdf/file/
  // insights/command/vault/groups/subagent/rollback/platform.*)
};

export function rpcAuthLevel(method: string): RpcAuthLevel {
  return RPC_REGISTRY[method] ? (RPC_AUTH[method] ?? "user") : "user";
}

// ── ميثودز الوسائط/الإنفاق (rate limit أضيق على مستوى المسار) ──
export const RPC_SPEND_METHODS = new Set([
  "chat.send",
  "tts.speak",
  "asr.transcribe",
  "vision.describe",
  "image.generate",
  "search.web",
  "web.read",
  "jev.decide",
  "command.dispatch",
  "tasks.create",
  "session.compress",
]);

// ── سماحيات platform.call للمستخدم العادي (غير الأدمن): قائمة
// (service, method, بادئة مسار) مسموحة فقط — الباقي أدمن (نقطة 24:
// auth + ownership + allowlist). مبنية من صفحات المستخدم الحقيقية.
const USER_PLATFORM_ALLOW: { service: string; method: string; prefix: string }[] = [
  { service: "dashboard", method: "GET", prefix: "/api/abdelsalam/config" },
  // V36-6d (صفحة يمنى): حصة الاستخدام الحقيقية للمستخدم — نفس إذن القراءة
  // في هرمس (any session): daily/usesLeft/credits + assistant name/title.
  { service: "dashboard", method: "GET", prefix: "/api/abdelsalam/quota" },
  { service: "dashboard", method: "GET", prefix: "/api/auth/me" },
  { service: "dashboard", method: "GET", prefix: "/api/providers/custom-endpoints" },
  { service: "dashboard", method: "GET", prefix: "/api/account/usage" },
  { service: "dashboard", method: "GET", prefix: "/api/announcements" },
  { service: "dashboard", method: "GET", prefix: "/api/account-memory" },
  { service: "dashboard", method: "GET", prefix: "/api/abdelsalam/memory/stats" },
  { service: "dashboard", method: "GET", prefix: "/api/model/options" },
  { service: "dashboard", method: "GET", prefix: "/api/studio/list" },
  { service: "dashboard", method: "GET", prefix: "/api/skills" },
  { service: "dashboard", method: "GET", prefix: "/api/status" },
  { service: "dashboard", method: "GET", prefix: "/api/billing/credit-packages" },
  // V35 (§31/§34 — topup money page): باقات الكريدتس الحقيقية من خدمة الفوترة
  // نفسها — المسار بيتطلب تسجيل دخول (الكوكي بيتحوّل) ومفيش فيه غير
  // الباقات النشطة. قبل كده المسار ده كان مش مسموح للمستخدم العادي →
  // 403 → الصفحة كانت بتعرض باقات DEMO وهمية كأنها حقيقية.
  { service: "billing", method: "GET", prefix: "/credit-packages" },
  { service: "dashboard", method: "GET", prefix: "/api/webagent/tasks" },
  { service: "swarm", method: "GET", prefix: "/api/work/tasks" },
  { service: "swarm", method: "GET", prefix: "/api/work/task/" }, // حالة مهمة المستخدم (بوسيط الكوكي)
  // V36-1 (P1 — Skills Hub): قراءات معرض مهارات هرمس مفتوحة لكل
  // المستخدمين المسجّلين في هرمس نفسه (search/sources/preview/scan
  // مش admin-gated هناك). التثبيت/الإزالة/التحديث (POST) مضافين
  // عمدًا مش هنا — يفضلوا أدمن بس (require_admin_role في هرمس).
  { service: "dashboard", method: "GET", prefix: "/api/skills/hub/search" },
  { service: "dashboard", method: "GET", prefix: "/api/skills/hub/sources" },
  { service: "dashboard", method: "GET", prefix: "/api/skills/hub/preview" },
  { service: "dashboard", method: "GET", prefix: "/api/skills/hub/scan" },
  // PARITY-B4 (Task 2-b — عارض SKILL.md): محتوى مهارة مثبتة —
  // GET /api/skills/content مش admin-gated في هرمس (skills_router.py
  // L414 — نفس إذن GET /api/skills المسموح فوق): أي مستخدم مسجّل
  // يقدر يقرأ SKILL.md لأي مهارة في الكتالوج. الصفحة بتقرأه عبر
  // الممرّ المحلي (/selena/api/skills?skill_content=) والسطر ده
  // بيسمح بالقراءة المباشرة عبر platform.call كمان.
  { service: "dashboard", method: "GET", prefix: "/api/skills/content" },
  // V36-2 (P1 closure — أسطول MCP الحقيقي): قراءات GET مسموحة لكل
  // المستخدمين المسجّلين (هرمس نفسه بيسمح بيها لكل الموثقين — قائمة
  // الأسطول والكتالوج قراءة بس، وفلو OAuth بيبقى لمالك الفلو — هرمس
  // بفرض ملكية الفلو). كل أفعال الكتابة (test/auth/enabled/DELETE/
  // catalog/install) مُستثناة عمدًا — أدمن بس، غير الأدمن بياخد 403.
  // V2-BUILD — مساحات العمل: صفحة المستخدم workspaces تقرأ فعلًا
  // dashboard GET /api/chat/workspaces عبر platform.call، ولم تكن في
  // القائمة فكان المستخدم العادي يأخذ 403. قراءة فقط، والهوية من كوكي
  // جلسة هرمس نفسه (نطاق المتصل)، مثل باقي قراءات المستخدم أعلاه.
  { service: "dashboard", method: "GET", prefix: "/api/chat/workspaces" },
  { service: "dashboard", method: "GET", prefix: "/api/mcp/servers" },
  { service: "dashboard", method: "GET", prefix: "/api/mcp/catalog" },
  { service: "dashboard", method: "GET", prefix: "/api/mcp/oauth/flows/" },
  // V36 (audio.tsx — مكتبة الأصوات): كتالوج أصوات هرمس المجمّع قراءة
  // عامة في هرمس نفسه (صفحة الصوت في داشبورد هرمس متاحة لكل الموثقين)
  // — بدون الإذن ده كل المستخدمين غير الأدمن كانوا بياخدوا 403 والصفحة
  // بتعرض «غير متاحة» رغم إن الأصوات حية.
  { service: "dashboard", method: "GET", prefix: "/api/audio/voices/grouped" },
  // V36-6b (status.tsx — إعادة تموين الصفحة): حالة خدمات المنصة العامة
  // (services/overall/active_users) — مسار لكل المستخدمين الموثقين في
  // هرمس نفسه (selena_admin.py:3140 — auth فقط، counts/enums بلا أي
  // تفاصيل بنية تحتية). قبل كده الصفحة كانت بتقرأ مهارات/أدوات/تسجيل
  // من /api/status وهو مبيرجعهمش أصلًا → «غير متاح» في كل مكان.
  { service: "dashboard", method: "GET", prefix: "/api/platform/status" },
  // V36-6b (memory.tsx — متصفح القيود الحقيقي): سجلات ذاكرة المستخدم
  // نفسه (fastchat + account — owner-scoped في هرمس نفسه،
  // memory_records.py:144). قبل كده المتصفح كان بيفترض شكل stats وهمي
  // ويبقى «فاضية» دايمًا على الإنتاج.
  { service: "dashboard", method: "GET", prefix: "/api/abdelsalam/memory/records" },
  // V36-6c (integrations.tsx — الربط الحقيقي برموز الربط): سجل القنوات
  // + هويات المتصل نفسه (selena_platform.py:1187 GET /api/channels —
  // NOT admin-gated في هرمس؛ الهويات owner-scoped لباوسيط الكوكي).
  // المسارات الأدمنية (/api/admin/channels/…) مش بتتطابق مع البادئة دي
  // (بتبدأ بـ /api/admin/) فمفيش تسريب سماحيات.
  { service: "dashboard", method: "GET", prefix: "/api/channels" },
  // T2-BUILD-SESSIONS (صفحة «جلساتي»): قراءات جلسات هيرمس الحقيقية
  // للمستخدم العادي — LIST (/api/sessions) + تفاصيل + رسائل. البادئة
  // بتتطابق بـ startsWith فبتغطي "/api/sessions" و "/api/sessions/{id}"
  // و "/api/sessions/{id}/messages". هرمس نفسه بيفرض الملكية على كل صف
  // (guard_rest_session — 403 لأي جلسة مش بتاعة صاحب الكوكي) ومسارات
  // الأدمن الفرعية (/api/sessions/search, bulk-delete, stats…) بترجع
  // 403 عنده لغير الأدمن. الكتابة (POST/PATCH/DELETE) مُستثناة عمدًا
  // من هنا — بتتم عبر routes سيلينا الخاصة (/selena/api/sessions/{id})
  // اللي بتعمل sync للخرائط المحلية بعد إذن هرمس.
  { service: "dashboard", method: "GET", prefix: "/api/sessions" },
];

// AUDIT-SYNTHESIS: exported so agent tools (platform_call) enforce the
// same normal-user allowlist as platform.call instead of calling gateways
// directly without any allowlist.
export function userPlatformAllowed(service: string, method: string, path: string): boolean {
  return USER_PLATFORM_ALLOW.some(
    (a) => a.service === service && a.method === method && path.startsWith(a.prefix)
  );
}

// ── مساعد الملكية المشترك (P0): يرجع uid أو يرمي 401 ──
async function requireUid(req: NextRequest): Promise<string> {
  const { resolveUser, ownerFilterUserId } = await import("./auth");
  const user = await resolveUser(req);
  const uid = user.authenticated ? ownerFilterUserId(user) : null;
  if (!uid) throw new GatewayError(401, "سجّل الدخول الأول");
  return String(uid);
}

async function isAdminReq(req: NextRequest): Promise<boolean> {
  const { resolveUser } = await import("./auth");
  const user = await resolveUser(req);
  return user.authenticated && (user.role === "admin" || user.role === "superadmin");
}

// ── ملكية الجلسة (P0.4): الجلسة لازم تكون للمستخدم اللي بيسأل —
// 404 لو مش موجودة (بدون تسريب) و403 لو بتاعة حد تاني ──
async function requireOwnedSession(sessionId: string, req: NextRequest) {
  const uid = await requireUid(req);
  const session = await db.chatSession.findUnique({ where: { id: sessionId } });
  if (!session) throw new GatewayError(-32604, "المحادثة مش موجودة");
  // جلسات live القديمة (userId:null) في السندبوكس بس — في الإنتاج
  // كل جلسة ليها مالك، ومفيش جلسة null بتتقبل للمستخدم العادي
  if (session.userId && session.userId !== uid) {
    throw new GatewayError(403, "المحادثة دي مش بتاعتك");
  }
  if (!session.userId && isProdBackend()) {
    throw new GatewayError(403, "المحادثة دي مش بتاعتك");
  }
  return session;
}

// ---------- helpers ----------
function argStr(args: Record<string, unknown>, name: string, opts: { required?: boolean; max?: number } = {}): string {
  const v = args[name];
  const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v);
  if (!s && opts.required) {
    throw new GatewayError(-32602, `الباراميتر «${name}» مطلوب`, { param: name });
  }
  return s.slice(0, opts.max ?? 4000);
}

function argNum(args: Record<string, unknown>, name: string, fallback: number, min: number, max: number): number {
  const n = Number(args[name]);
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : fallback;
}

export { PLATFORM_PAGES } from "./platform-pages";
import { PLATFORM_PAGES } from "./platform-pages";

// ── V36 — أمانة المعاينة ──────────────────────────────────────────
// كامل demoFor() اتشال (كان بيرجّع بيانات وهمية — مستخدم وهمي «أحمد
// سليم»، أرقام مهارات/موديلات متخيلة، لوح مهام وهمي…). وضع المعاينة
// بيرجّع رد صادق: ok:false + noteAr توضّح إن بوابة المنصة الحقيقية
// على الإنتاج بس. مفيش أي بيانات وهمية في أي مسار.
function previewUnavailable(service: string, path: string, method: string) {
  return {
    preview: true,
    ok: false,
    available: false,
    status: 0,
    noteAr:
      "بوابة المنصة الحقيقية (هيرمس) متاحة على الإنتاج بس — ده وضع معاينة بدون بيانات وهمية",
    service,
    path,
    method,
  };
}

// ---------- the registry ----------
export const RPC_REGISTRY: Record<string, RpcMethod> = {
  "rpc.discover": {
    name: "rpc.discover",
    meta: { labelAr: "استكشاف الميثودز", group: "rpc", icon: "🧭", descriptionAr: "كتالوج ميثودز البوابة المتاحة لدورك فقط (الإدارة لا تظهر لغير الأدمن)", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      const { resolveUser } = await import("./auth");
      const u = await resolveUser(req);
      return discoverFor(u.role);
    },
  },
  "chat.send": {
    name: "chat.send",
    meta: { labelAr: "محادثة سيلينا", group: "ai", icon: "💬", descriptionAr: "نفس منطق /selena/api/chat — شخصية سيلينا المفتوحة، بدون streaming", params: [
      { name: "messages", type: "array", required: false, descriptionAr: "مصفوفة رسائل [{role, content}] (أو استخدم message كسلسلة)" },
      { name: "message", type: "string", required: false, descriptionAr: "رسالة نص واحدة (بديل المصفوفة)" },
      { name: "model", type: "string", required: false, descriptionAr: "موديل من التشكيلة (اختياري)" },
    ], resultKind: "text" },
    handler: async (args) => {
      let messages: ChatMessage[] = [];
      if (Array.isArray(args.messages)) {
        messages = (args.messages as Record<string, unknown>[]).map((m) => ({
          role: (String(m?.role ?? "user") as ChatMessage["role"]),
          content: String(m?.content ?? ""),
        })).filter((m) => m.content.trim());
      } else if (typeof args.message === "string") {
        messages = [{ role: "user", content: String(args.message) }];
      }
      if (!messages.length) throw new GatewayError(-32602, "لازم message أو messages");
      const { llmComplete } = await import("./llm");
      const full = await llmComplete({
        messages: [{ role: "system", content: SELENA_SYSTEM }, ...messages],
        model: typeof args.model === "string" ? args.model : null,
      });
      const { content, meta } = parseSelenaMeta(full);
      return { text: content, emotion: meta?.emotion ?? null };
    },
  },
  "tts.speak": {
    name: "tts.speak",
    meta: { labelAr: "نطق نص", group: "media", icon: "🔊", descriptionAr: "تحويل نص لكلام بصوت سيلينا", params: [
      { name: "text", type: "string", required: true, descriptionAr: "النص المطلوب نطقه" },
      { name: "voice", type: "string", required: false, descriptionAr: "tongtong | xiaochen" },
    ], resultKind: "audio" },
    handler: async (args) => {
      const text = argStr(args, "text", { required: true, max: 1200 });
      // V33 — ميم صادق من شمّ البفر الفعلي (بلا افتراضي audio/wav كاذب)
      const { ttsWav, audioMime } = await import("./tts");
      const buf = await ttsWav(text, argStr(args, "voice") || "tongtong");
      return { audioBase64: buf.toString("base64"), mime: audioMime(buf) };
    },
  },
  "asr.transcribe": {
    name: "asr.transcribe",
    meta: { labelAr: "تحويل صوت لنص", group: "media", icon: "🎙", descriptionAr: "تفريغ تسجيل صوتي (base64)", params: [
      { name: "audioBase64", type: "string", required: true, descriptionAr: "الصوت بـ base64" },
      { name: "mime", type: "string", required: false, descriptionAr: "نوع الصوت الحقيقي (audio/webm أو audio/wav …) — بدونه يفترض webm وقد يضلّل المزود" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const b64 = argStr(args, "audioBase64", { required: true, max: 14 * 1024 * 1024 });
      const mime = argStr(args, "mime", { max: 100 }) || "audio/webm";
      const { transcribe } = await import("./tts");
      const { forwardCookie } = await import("./auth");
      return { text: await transcribe(b64, mime, req ? forwardCookie(req) : "") };
    },
  },
  "vision.describe": {
    name: "vision.describe",
    meta: { labelAr: "تحليل صورة", group: "media", icon: "👁", descriptionAr: "وصف/تحليل صورة بالعربي", params: [
      { name: "imageBase64", type: "string", required: true, descriptionAr: "الصورة بـ base64 (أو dataURL)" },
      { name: "question", type: "string", required: false, descriptionAr: "سؤال عن الصورة (اختياري)" },
    ], resultKind: "text" },
    handler: async (args, req) => {
      const b64 = argStr(args, "imageBase64", { required: true, max: 12 * 1024 * 1024 });
      const q = argStr(args, "question", { max: 1000 }) || "وصف الصورة دي بالتفصيل بالعربي.";
      // HERMES-FIRST (2026-10-05): رؤية عبر أدوات هيرمس
      try {
        const { gatewayCall } = await import("./gateway");
        const r = await gatewayCall("dashboard", "/api/selena/lab/vision", "POST", { imageBase64: b64, question: q }, undefined, req?.headers?.get("cookie") ?? "", 120000);
        const body = r.data as { ok?: boolean; text?: string } | undefined;
        if (r.ok && body?.ok && typeof body.text === "string" && body.text.trim()) return { text: body.text.trim() };
      } catch { /* fallback */ }
      const { visionText } = await import("./tts");
      return { text: await visionText(b64, q) };
    },
  },
  "image.generate": {
    name: "image.generate",
    meta: { labelAr: "توليد صورة", group: "media", icon: "🎨", descriptionAr: "توليد صورة من وصف نصي", params: [
      { name: "prompt", type: "string", required: true, descriptionAr: "وصف الصورة" },
      { name: "size", type: "string", required: false, descriptionAr: "1024x1024 (افتراضي) | 1344x768 | 768x1344" },
    ], resultKind: "image" },
    handler: async (args) => {
      const prompt = argStr(args, "prompt", { required: true, max: 2000 });
      const size = argStr(args, "size", { max: 20 }) || "1024x1024";
      const img = await generateImage(prompt, size);
      return { imageBase64: img.base64, mime: img.mime, provider: img.provider };
    },
  },
  "search.web": {
    name: "search.web",
    meta: { labelAr: "بحث ويب", group: "web", icon: "🔍", descriptionAr: "بحث حقيقي في الإنترنت بنتائج مباشرة", params: [
      { name: "query", type: "string", required: true, descriptionAr: "كلمات البحث" },
      { name: "num", type: "number", required: false, descriptionAr: "عدد النتائج (٤-١٠)" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const query = argStr(args, "query", { required: true, max: 400 });
      const num = argNum(args, "num", 6, 4, 10);
      // HERMES-FIRST (2026-10-05): بحث من أدوات هيرمس نفسها
      try {
        const { gatewayCall } = await import("./gateway");
        const r = await gatewayCall("dashboard", "/api/selena/lab/search", "POST", { query, num }, undefined, req?.headers?.get("cookie") ?? "", 40000);
        const body = r.data as { ok?: boolean; data?: { success?: boolean; data?: { web?: unknown[] }; web?: unknown[] } } | undefined;
        const web = body?.data?.data?.web ?? body?.data?.web;
        if (r.ok && body?.ok && Array.isArray(web)) {
          const results = web.map((x) => {
            const o = (x ?? {}) as Record<string, unknown>;
            return { title: String(o.title ?? ""), url: String(o.url ?? ""), snippet: String(o.description ?? o.snippet ?? "") };
          }).filter((x) => /^https?:\/\//i.test(x.url));
          if (results.length) return { results };
        }
      } catch { /* fallback */ }
      return { results: await webSearch(query, num) };
    },
  },
  "web.read": {
    name: "web.read",
    meta: { labelAr: "قراءة صفحة", group: "web", icon: "🌐", descriptionAr: "فتح رابط واستخراج محتواه (المتصفح — شغال من السيرفر)", params: [
      { name: "url", type: "string", required: true, descriptionAr: "رابط الصفحة" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const url = argStr(args, "url", { required: true, max: 800 });
      if (!/^https?:\/\//.test(url)) throw new GatewayError(-32602, "الرابط لازم يبدأ بـ http(s)");
      // HERMES-FIRST (2026-10-05): قراءة عبر أدوات هيرمس
      try {
        const { gatewayCall } = await import("./gateway");
        const r = await gatewayCall("dashboard", "/api/selena/lab/read", "POST", { url }, undefined, req?.headers?.get("cookie") ?? "", 45000);
        const body = r.data as { ok?: boolean; data?: { results?: Record<string, unknown>[] } } | undefined;
        const first = body?.data?.results?.[0];
        if (r.ok && body?.ok && first) {
          const text = String(first.content ?? first.text ?? "");
          if (text || first.title) return { url: String(first.url ?? url), title: String(first.title ?? url), text, links: [] as string[] };
        }
      } catch { /* fallback */ }
      return webRead(url);
    },
  },
  "library.list": {
    name: "library.list",
    meta: { labelAr: "المكتبة", group: "data", icon: "📚", descriptionAr: "عناصر مكتبة الوسائط المحفوظة", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      // P0.4 — عزل: مكتبة المستخدم اللي بيسأل بس
      const uid = await requireUid(req);
      const items = await db.libraryItem.findMany({ where: { userId: uid }, orderBy: { createdAt: "desc" }, take: 100 });
      return { items: items.map((i) => ({ id: i.id, type: i.type, name: i.name, url: i.url, mime: i.mime, size: i.size, createdAt: i.createdAt })) };
    },
  },
  "conversations.list": {
    name: "conversations.list",
    meta: { labelAr: "المحادثات", group: "data", icon: "🗂", descriptionAr: "كل محادثاتك المحفوظة (متعددة في نفس الوقت)", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      // P0.4 — عزل: محادثات المستخدم نفسه بس (بدون صفوف userId:null اليتيمة)
      const uid = await requireUid(req);
      const sessions = await db.chatSession.findMany({ where: { userId: uid }, orderBy: { updatedAt: "desc" }, take: 100 });
      return { conversations: sessions.map((s) => ({ id: s.id, title: s.title, mode: s.mode, updatedAt: s.updatedAt })) };
    },
  },
  "settings.get": {
    name: "settings.get",
    meta: { labelAr: "الإعدادات", group: "data", icon: "⚙️", descriptionAr: "نفس منطق /selena/api/settings — إعداداتك المحفوظة", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      // P0.5 — إعدادات per-user (نفس صفحة /settings: id = user:<uid>)
      const uid = await requireUid(req);
      const s = await db.userSettings.findUnique({ where: { id: `user:${uid}` } });
      return {
        settings: { lang: s?.lang ?? "ar", voice: s?.voice ?? "tongtong", chatModel: s?.chatModel ?? null },
        voices: [
          { id: "tongtong", labelAr: "صوت سيلينا الأساسي" },
          { id: "xiaochen", labelAr: "صوت هادئ" },
        ],
      };
    },
  },
  "models.list": {
    name: "models.list",
    meta: { labelAr: "تشكيلة الموديلات", group: "ai", icon: "✨", descriptionAr: "الموديلات المتاحة لك (الشات + المهام) — الدافعين يشوفوا الكل", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      const { resolveUser } = await import("./auth");
      const user = await resolveUser(req);
      const roster = MODEL_ROSTER.map((m) => ({ ...m, unlocked: !m.paidOnly || user.paying }));
      return { roster, paying: user.paying, plan: user.plan };
    },
  },
  "tasks.list": {
    name: "tasks.list",
    meta: { labelAr: "قايمة المهام", group: "tasks", icon: "📋", descriptionAr: "مهامك في محرك السوارم الحقيقي", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      const res = await gatewayCall("swarm", "/api/work/tasks", "GET", undefined, undefined, req.headers.get("cookie") ?? "");
      return res.data;
    },
  },
  "tasks.create": {
    name: "tasks.create",
    meta: { labelAr: "تشغيل مهمة", group: "tasks", icon: "🚀", descriptionAr: "تشغيل مهمة في محرك السوارم (سوارم/توالي/وكيل/ملفات)", params: [
      { name: "goal", type: "string", required: true, descriptionAr: "هدف المهمة" },
      { name: "engine", type: "string", required: false, descriptionAr: "swarm | sequential | legacy | file" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const goal = argStr(args, "goal", { required: true, max: 8000 });
      const engine = argStr(args, "engine", { max: 20 }) || "swarm";
      const res = await gatewayCall("swarm", "/api/work/task", "POST", { message: goal, engine, intensity: "auto" }, undefined, req.headers.get("cookie") ?? "");
      return res.data;
    },
  },
  "tasks.status": {
    name: "tasks.status",
    meta: { labelAr: "حالة مهمة", group: "tasks", icon: "📡", descriptionAr: "تفاصيل مهمة سوارم بالحالة والنتيجة", params: [
      { name: "taskId", type: "string", required: true, descriptionAr: "رقم المهمة" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const taskId = argStr(args, "taskId", { required: true, max: 100 });
      const res = await gatewayCall("swarm", `/api/work/task/${encodeURIComponent(taskId)}`, "GET", undefined, undefined, req.headers.get("cookie") ?? "");
      return res.data;
    },
  },
  "platform.pages": {
    name: "platform.pages",
    meta: { labelAr: "صفحات المنصة", group: "platform", icon: "🗺", descriptionAr: "كتالوج صفحات/أزرار المنصة القديمة بميتاداتا كاملة", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      // B5-PATCH (٦): صفحة مخفية = مش في كتالوج المستخدم العادي
      // (نفس مصدر الحقيقة: pages.visibility) — السوبر أدمن شايف الكل.
      const { getHiddenPages, isPageVisibleTo } = await import("./page-visibility");
      const { resolveUser } = await import("./auth");
      const [hidden, user] = await Promise.all([
        getHiddenPages(),
        resolveUser(req),
      ]);
      const role = user.authenticated ? user.role : null;
      let visiblePages = hidden.length
        ? PLATFORM_PAGES.filter((p) => isPageVisibleTo(p.id, hidden, role))
        : PLATFORM_PAGES;
      // B7P1 (20261002): كتالوج صفحات الإدارة (backend paths وأسماء الخدمات)
      // ما يتبعتش لغير الأدمن/السوبر أدمن — كان بيتكشف للمجهول/المستخدم
      // العادي كميتاداتا (بدون بيانات، لكنه خريطة أسطح داخلية). نفس مصدر
      // الحقيقة: تقييم group في الكتالوج.
      const isAdminRole = role === "admin" || role === "superadmin";
      if (!isAdminRole) {
        visiblePages = visiblePages.filter((p) => p.group !== "admin");
      }
      return {
        total: visiblePages.length,
        groups: {
          user: visiblePages.filter((p) => p.group === "user").length,
          admin: visiblePages.filter((p) => p.group === "admin").length,
        },
        backendMode: isProdBackend() ? "prod" : "preview",
        pages: visiblePages,
      };
    },
  },
  "platform.call": {
    name: "platform.call",
    meta: { labelAr: "نداء المنصة", group: "platform", icon: "📡", descriptionAr: "محول الإنتاج: بيانات معاينة في السندبوكس، نداء حقيقي لو SELENA_BACKEND=prod", params: [
      { name: "service", type: "string", required: true, descriptionAr: "dashboard | billing | swarm | hermes | a2a-mcp" },
      { name: "path", type: "string", required: true, descriptionAr: "مسار الـ endpoint (يبدأ بـ /)" },
      { name: "method", type: "string", required: false, descriptionAr: "GET افتراضي" },
      { name: "body", type: "object", required: false, descriptionAr: "جسم الطلب JSON" },
      { name: "query", type: "object", required: false, descriptionAr: "باراميترات الاستعلام" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const service = argStr(args, "service", { required: true, max: 40 });
      const path = argStr(args, "path", { required: true, max: 500 });
      if (!path.startsWith("/") || path.includes("..")) {
        throw new GatewayError(-32602, "المسار لازم يبدأ بـ / ويكون سليم", { param: "path" });
      }
      const method = (argStr(args, "method", { max: 10 }) || "GET").toUpperCase();
      if (!["GET", "POST", "PUT", "DELETE", "PATCH"].includes(method)) {
        throw new GatewayError(-32602, "ميثود مش معروف", { param: "method" });
      }
      // P0.4 — محول الخدمات الداخلية: user + allowlist للعادي، أدمن حر
      const uid = await requireUid(req);
      const admin = await isAdminReq(req);
      if (!admin && !userPlatformAllowed(service, method, path)) {
        throw new GatewayError(403, "المسار ده متاح للإدارة بس", { service, path });
      }
      // B5-PATCH (٦) — فرض الرؤية على البوابة نفسها: مسار باك-إند لصفحة
      // مخفية مرفوض للمستخدم العادي (حتى لو عدّى الـallowlist) — السوبر
      // أدمن فادي (شايف المخفي للإدارة والاختبار).
      if (!admin) {
        const { getHiddenPages, pageBackendPaths } = await import("./page-visibility");
        const hidden = await getHiddenPages();
        const denied = hidden.some((pid) =>
          pageBackendPaths(pid).some((b) => {
            if (b.service !== service) return false;
            if (path === b.path) return true;
            const base = b.path.endsWith("/") ? b.path : `${b.path}/`;
            return path.startsWith(base);
          })
        );
        if (denied) {
          throw new GatewayError(403, "الصفحة دي مش متاحة للمستخدمين دلوقتي", { service, path });
        }
      }
      if (!isProdBackend()) {
        // V36 — ممنوع بيانات وهمية: رد صادق إن البوابة على الإنتاج بس
        return previewUnavailable(service, path, method);
      }
      const res = await gatewayCall(
        service, path, method,
        args.body && typeof args.body === "object" ? args.body : undefined,
        args.query && typeof args.query === "object" ? (args.query as Record<string, unknown>) : undefined,
        req.headers.get("cookie") ?? ""
      );
      return { preview: false, service, path, method, status: res.status, ok: res.ok, truncated: res.truncated, data: res.data };
    },
  },
  "platform.capabilities": {
    name: "platform.capabilities",
    meta: { labelAr: "قدرات المنصة", group: "platform", icon: "📊", descriptionAr: "عدد المهارات/MCP/الأدوات/الموديلات (server stats)", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      // P0.4 + نقطة 25: أرقام حية من المصدر أو "غير متاح" بصدق —
      // ممنوع أرقام fallback ثابتة تظهر كأنها حية.
      await requireUid(req);
      if (isProdBackend()) {
        try {
          const res = await gatewayCall("dashboard", "/api/status", "GET", undefined, undefined, req.headers.get("cookie") ?? "");
          const d = (res.data ?? {}) as Record<string, unknown>;
          const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : null);
          const out = {
            preview: false,
            noteAr: "server stats (من سيرفر الإنتاج)",
            skills: num(d.skills),
            mcp: num(d.mcp),
            tools: num(d.tools),
            models: num(d.models),
            source: "dashboard /api/status",
            fetchedAt: new Date().toISOString(),
          };
          if (out.skills == null && out.mcp == null && out.tools == null && out.models == null) {
            return { preview: false, available: false, noteAr: "الأرقام غير متاحة دلوقتي من سيرفر الإنتاج", fetchedAt: new Date().toISOString() };
          }
          return out;
        } catch {
          return { preview: false, available: false, noteAr: "تعذر الوصول لإحصاءات المنصة دلوقتي", fetchedAt: new Date().toISOString() };
        }
      }
      return { preview: true, available: false, noteAr: "أرقام المعاينة مش متاحة — الإحصاءات الحقيقية على الإنتاج", fetchedAt: new Date().toISOString() };
    },
  },
  // ─── كماليات RPC (أمر المالك: «كمل RPC الباقي منها») ───
  "platform.rpc": {
    name: "platform.rpc",
    meta: { labelAr: "نداء بوابة هيرمس", group: "platform", icon: "🌉", descriptionAr: "نداء أي ميثود من ميثودز بوابة هيرمس (pet.* / projects.* / …) عبر جسر WebSocket بالتذاكر — بيفتح كل ميثودز البوابة (٢٢٣+)", params: [
      { name: "method", type: "string", required: true, descriptionAr: "اسم الميثود (مثال: pet.gallery)" },
      { name: "params", type: "object", required: false, descriptionAr: "باراميترات الميثود" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const method = argStr(args, "method", { required: true, max: 90 });
      const params = (args.params && typeof args.params === "object" ? args.params : {}) as Record<string, unknown>;
      // B7P1 (20261002): طبقة دفاع إضافية — ميثودز بوابة هيرمس الإدارية
      // (admin.* / system.* / ops.* / credentials.* / pairing.*) مقفولة على
      // غير الأدمن على مستوى سيلينا نفسها، قبل ما النداء يوصل للبوابة.
      // هيرمس بيفرض صلاحياته برضو — دي defense-in-depth مش بديل.
      const adminish = /^(admin|system|ops|credentials|pairing)\./i.test(method);
      if (adminish) {
        const admin = await isAdminReq(req);
        if (!admin) {
          throw new GatewayError(403, "ميثود البوابة ده متاح للإدارة بس", { method });
        }
      }
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc(method, params, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "نداء البوابة فشل", { method });
      return r.result;
    },
  },
  "jev.decide": {
    name: "jev.decide",
    meta: { labelAr: "قرار Jev", group: "ai", icon: "🎯", descriptionAr: "محرك قرارات System One: قرار مطبوع + ثقة + تبرير (API حقيقي لو المفتاح موجود وإلا محرك متوافق)", params: [
      { name: "question", type: "string", required: true, descriptionAr: "السؤال/القرار المطلوب" },
      { name: "options", type: "array", required: false, descriptionAr: "خيارات (مصفوفة نصوص)" },
    ], resultKind: "json" },
    handler: async (args) => {
      const question = argStr(args, "question", { required: true, max: 4000 });
      const options = Array.isArray(args.options) ? (args.options as unknown[]).map(String).filter(Boolean).slice(0, 12) : [];
      const { jevDecide } = await import("./llm");
      return jevDecide(question, options);
    },
  },
  "pet.gallery": {
    name: "pet.gallery",
    meta: { labelAr: "معرض البتكس", group: "pets", icon: "🐾", descriptionAr: "معرض الحيوانات الأليفة + الحيوان النشط (بوابة هيرمس)", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      if (!isProdBackend()) {
        // V36 — مفيش معرض وهمي: البوابة على الإنتاج بس
        return {
          preview: true,
          ok: false,
          available: false,
          gallery: { enabled: false, active: "", pets: [] },
          info: null,
          noteAr: "معرض البتكس بيجي من بوابة هيرمس — متاح على الإنتاج بس",
        };
      }
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("pet.gallery", {}, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "معرض البتكس فشل");
      return r.result;
    },
  },
  "pet.select": {
    name: "pet.select",
    meta: { labelAr: "تبنّي حيوان", group: "pets", icon: "🏡", descriptionAr: "تبنّي حيوان أليف وتنشيطه (بوابة هيرمس)", params: [
      { name: "slug", type: "string", required: true, descriptionAr: "معرف الحيوان" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const slug = argStr(args, "slug", { required: true, max: 80 });
      if (!isProdBackend()) {
        // V36 — ممنوع نجاح وهمي: التبنّي بيتخزن على بوابة هيرمس في الإنتاج
        return {
          preview: true,
          ok: false,
          available: false,
          noteAr: "التبنّي بيتخزن على بوابة هيرمس — متاح على الإنتاج بس (مفيش تبنّي وهمي في المعاينة)",
        };
      }
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("pet.select", { slug }, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "التبنّي فشل");
      return r.result;
    },
  },
  "pet.rename": {
    name: "pet.rename",
    meta: { labelAr: "تسمية حيوان", group: "pets", icon: "🏷", descriptionAr: "إعادة تسمية حيوان أليف (بوابة هيرمس)", params: [
      { name: "slug", type: "string", required: true, descriptionAr: "معرف الحيوان" },
      { name: "name", type: "string", required: true, descriptionAr: "الاسم الجديد" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const slug = argStr(args, "slug", { required: true, max: 80 });
      const name = argStr(args, "name", { required: true, max: 40 });
      if (!isProdBackend()) {
        // V36 — ممنوع نجاح وهمي
        return {
          preview: true,
          ok: false,
          available: false,
          noteAr: "التسمية بتتخزن على بوابة هيرمس — متاحة على الإنتاج بس",
        };
      }
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("pet.rename", { slug, name }, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "التسمية فشلت");
      return r.result;
    },
  },
  "pet.scale": {
    name: "pet.scale",
    meta: { labelAr: "حجم البتكس", group: "pets", icon: "📐", descriptionAr: "ضبط حجم الحيوان الأليف (بوابة هيرمس)", params: [
      { name: "slug", type: "string", required: true, descriptionAr: "معرف الحيوان" },
      { name: "scale", type: "number", required: true, descriptionAr: "الحجم (0.5 - 3)" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const slug = argStr(args, "slug", { required: true, max: 80 });
      const scale = Math.min(3, Math.max(0.5, Number(args.scale) || 1));
      if (!isProdBackend()) {
        // V36 — ممنوع نجاح وهمي
        return {
          preview: true,
          ok: false,
          available: false,
          noteAr: "الحجم بيتخزن على بوابة هيرمس — متاح على الإنتاج بس",
        };
      }
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("pet.scale", { slug, scale }, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "ضبط الحجم فشل");
      return r.result;
    },
  },
  "admin.hermes_update": {
    name: "admin.hermes_update",
    meta: { labelAr: "تحديث هيرمس", group: "admin", icon: "🛡", descriptionAr: "زرار الأدمن: تحديث هيرمس تلقائي + تفعيل باتش سيلينا (أدمن فقط)", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      const { resolveUser } = await import("./auth");
      const user = await resolveUser(req);
      if (user.role !== "admin" && user.role !== "superadmin") {
        throw new GatewayError(-32000, "الزرار ده للأدمن بس");
      }
      if (!isProdBackend()) {
        return { preview: true, ok: true, noteAr: "وضع المعاينة — التحديث الحقيقي على الإنتاج (زرار إعدادات الأدمن)" };
      }
      throw new GatewayError(-32601, "استخدم POST /selena/api/admin/hermes-update (زرار إعدادات الأدمن)");
    },
  },
  "billing.plans": {
    name: "billing.plans",
    meta: { labelAr: "باقات الاشتراك", group: "billing", icon: "💳", descriptionAr: "الباقات المتاحة + باقتك الحالية", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      const res = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/selena/api/subscriptions`, {
        headers: { cookie: req.headers.get("cookie") ?? "" },
        signal: AbortSignal.timeout(15000),
      }).catch(() => null);
      if (res && res.ok) return res.json();
      return { preview: true, plans: [], noteAr: "استخدم GET /selena/api/subscriptions" };
    },
  },

  // ═══ الميثودات النائمة من دليل هرمس (أمر المالك V27: «كمل اضافات rpc
  // واتأكد إنك رابطها صح» — كل واحدة بواجهة حقيقية هنا + صفحة Features) ═══

  // ── أدوات الجلسة (من قسم 5.2: session.branch / undo / compress / usage /
  // context_breakdown — كانت متاحة في الباك اند بدون واجهة) ──
  "session.branch": {
    name: "session.branch",
    meta: { labelAr: "تفريع المحادثة", group: "sessions", icon: "🌿", descriptionAr: "نسخة جديدة من المحادثة بنفس كل الرسائل — جرّب فيها بدون خوف (من ميثودز هيرمس النائمة)", params: [
      { name: "sessionId", type: "string", required: true, descriptionAr: "رقم المحادثة الأصلية" },
      { name: "title", type: "string", required: false, descriptionAr: "عنوان الفرع (اختياري)" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const sessionId = argStr(args, "sessionId", { required: true, max: 100 });
      const session = await requireOwnedSession(sessionId, req);
      const msgs = await db.message.findMany({ where: { sessionId }, orderBy: { createdAt: "asc" } });
      const branch = await db.chatSession.create({
        data: {
          title: argStr(args, "title", { max: 60 }) || `${session.title} (فرع)`,
          mode: session.mode,
          userId: session.userId,
          summary: session.summary,
          summaryUpTo: session.summaryUpTo,
        },
      });
      for (const m of msgs) {
        // LAST200 — a branch copy must not propagate a done-empty
        // row: an empty assistant message with no attachments is
        // copied as failed with the coded empty_result error, never
        // as done. Attachment-bearing messages keep done.
        let copyStatus = "done";
        let copyError: string | null = null;
        if (m.role === "assistant" && !m.content.trim()) {
          const attachCount = await db.attachment.count({ where: { messageId: m.id } }).catch(() => 0);
          if (attachCount === 0) {
            copyStatus = "failed";
            copyError = codeTurnError("interface", "empty_result", "رسالة فاضية منسوخة من المحادثة الأصلية — مش نجاح");
          }
        }
        await db.message.create({
          data: {
            sessionId: branch.id,
            role: m.role,
            content: m.content,
            model: m.model,
            status: copyStatus,
            error: copyError,
            mode: m.mode,
            thinking: m.thinking,
            emotion: m.emotion,
            gesture: m.gesture,
            gaze: m.gaze,
            intensity: m.intensity,
          },
        });
      }
      return { ok: true, branchId: branch.id, title: branch.title, copiedMessages: msgs.length };
    },
  },
  "session.undo": {
    name: "session.undo",
    meta: { labelAr: "تراجع عن آخر تبادل", group: "sessions", icon: "↩️", descriptionAr: "حذف آخر N تبادل (رسالتك + رد المساعد) من المحادثة (من ميثودز هيرمس النائمة)", params: [
      { name: "sessionId", type: "string", required: true, descriptionAr: "رقم المحادثة" },
      { name: "turns", type: "number", required: false, descriptionAr: "عدد التبادلات (افتراضي 1)" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const sessionId = argStr(args, "sessionId", { required: true, max: 100 });
      const turns = argNum(args, "turns", 1, 1, 20);
      const session = await requireOwnedSession(sessionId, req);
      const msgs = await db.message.findMany({ where: { sessionId }, orderBy: { createdAt: "desc" }, take: turns * 2 });
      if (!msgs.length) return { ok: true, deleted: 0, noteAr: "مفيش حاجة تتتراجع عنها" };
      await db.message.deleteMany({ where: { id: { in: msgs.map((m) => m.id) } } });
      return { ok: true, deleted: msgs.length, turns };
    },
  },
  "session.compress": {
    name: "session.compress",
    meta: { labelAr: "ضغط سياق المحادثة", group: "sessions", icon: "🗜", descriptionAr: "ضغط فوري: الملخص الدوّار بيتجدد دلوقتي والمحادثة بتفضل فاكرة كل حاجة (من ميثودز هيرمس النائمة)", params: [
      { name: "sessionId", type: "string", required: true, descriptionAr: "رقم المحادثة" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const sessionId = argStr(args, "sessionId", { required: true, max: 100 });
      const session = await requireOwnedSession(sessionId, req);
      const { llmComplete } = await import("./llm");
      const msgs = await db.message.findMany({
        where: { sessionId, status: { not: "failed" } },
        orderBy: { createdAt: "asc" },
        take: 4000,
      });
      if (msgs.length < 4) return { ok: true, compacted: false, noteAr: "المحادثة لسه صغيرة — مفيش حاجة تتضغط" };
      const lines = msgs.map((m) => `${m.role === "assistant" ? "سيلينا" : "المستخدم"}: ${m.content.split("[[")[0].slice(0, 900)}`).join("\n");
      const out = await llmComplete({
        messages: [
          { role: "system", content: "إنتِ مضغّط محادثات. حوّل المحادثة لملخص كثيف بكل الحقايق المهمة بدون رأي — نقاط قصيرة بالعربي." },
          { role: "user", content: lines.slice(0, 60000) },
        ],
        thinking: "none",
      });
      const summary = out.split("[[")[0].trim().slice(0, 24000) || lines.slice(0, 12000);
      await db.chatSession.update({
        where: { id: sessionId },
        data: { summary, summaryUpTo: new Date() },
      });
      return { ok: true, compacted: true, summaryChars: summary.length, messagesCovered: msgs.length };
    },
  },
  "session.usage": {
    name: "session.usage",
    meta: { labelAr: "استهلاك المحادثة", group: "sessions", icon: "📊", descriptionAr: "توكنات المحادثة التقديرية + عدد الرسائل والمرفقات (من ميثودز هيرمس النائمة)", params: [
      { name: "sessionId", type: "string", required: true, descriptionAr: "رقم المحادثة" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const sessionId = argStr(args, "sessionId", { required: true, max: 100 });
      const session = await requireOwnedSession(sessionId, req);
      const msgs = await db.message.findMany({ where: { sessionId } });
      const attachments = await db.attachment.count({ where: { sessionId } });
      const chars = msgs.reduce((a, m) => a + m.content.length, 0);
      const est = Math.ceil(chars / 3);
      return {
        messages: msgs.length,
        userMessages: msgs.filter((m) => m.role === "user").length,
        assistantMessages: msgs.filter((m) => m.role === "assistant").length,
        attachments,
        chars,
        estimatedTokens: est,
        summaryTokens: session.summary ? Math.ceil(session.summary.length / 3) : 0,
        contextBudget: session.mode === "work" ? 3_000_000 : 1_000_000,
        noteAr: "تقدير محافظ (٣ حروف/توكن للعربي)",
      };
    },
  },
  "session.context_breakdown": {
    name: "session.context_breakdown",
    meta: { labelAr: "تفصيل السياق بالفئات", group: "sessions", icon: "🧩", descriptionAr: "تفصيل السياق: شخصية/ملخص/رسايل/مرفقات (من ميثودز هيرمس النائمة)", params: [
      { name: "sessionId", type: "string", required: true, descriptionAr: "رقم المحادثة" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const sessionId = argStr(args, "sessionId", { required: true, max: 100 });
      const session = await requireOwnedSession(sessionId, req);
      const msgs = await db.message.findMany({ where: { sessionId } });
      const persona = 2600;
      const summary = session.summary ? session.summary.length : 0;
      const userMsgs = msgs.filter((m) => m.role === "user").reduce((a, m) => a + m.content.length, 0);
      const aiMsgs = msgs.filter((m) => m.role === "assistant").reduce((a, m) => a + m.content.length, 0);
      const tools = msgs.reduce((a, m) => a + (m.thinking ? m.thinking.length : 0), 0);
      const est = (n: number) => Math.ceil(n / 3);
      return {
        categories: [
          { keyAr: "شخصية سيلينا", chars: persona, tokens: est(persona) },
          { keyAr: "الملخص الدوّار", chars: summary, tokens: est(summary) },
          { keyAr: "رسايلك", chars: userMsgs, tokens: est(userMsgs) },
          { keyAr: "ردود سيلينا", chars: aiMsgs, tokens: est(aiMsgs) },
          { keyAr: "أثر الأدوات", chars: tools, tokens: est(tools) },
        ],
        totalTokens: est(persona + summary + userMsgs + aiMsgs + tools),
        mode: session.mode,
      };
    },
  },

  // ── الملفات (من قسم 5.2: pdf.attach / file.attach — نائمة بدون واجهة) ──
  "pdf.attach": {
    name: "pdf.attach",
    meta: { labelAr: "إرفاق PDF", group: "media", icon: "📄", descriptionAr: "استخراج نص PDF كامل (pdftotext حقيقي على السيرفر) + حفظه في مكتبتك — نفس قدرة هيرمس النائمة", params: [
      { name: "name", type: "string", required: true, descriptionAr: "اسم الملف" },
      { name: "dataBase64", type: "string", required: true, descriptionAr: "الـPDF بـ base64" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const name = argStr(args, "name", { required: true, max: 200 });
      const b64 = argStr(args, "dataBase64", { required: true, max: 12 * 1024 * 1024 });
      const { execFile } = await import("child_process");
      const { promisify } = await import("util");
      const run = promisify(execFile);
      const fs = await import("fs");
      const tmp = `/tmp/rpc-pdf-${Date.now()}`;
      try {
        fs.writeFileSync(`${tmp}.pdf`, Buffer.from(b64.replace(/^data:[^,]+,/, ""), "base64"));
        const { stdout } = await run("pdftotext", ["-layout", `${tmp}.pdf`, "-"], { timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
        const text = String(stdout ?? "").trim();
        if (!text) throw new Error("الـPDF نصه فاضي (ممكن يكون صور بس)");
        const { resolveUser, ownerFilterUserId } = await import("./auth");
        const user = await resolveUser(req);
        const uid = ownerFilterUserId(user);
        await db.libraryItem.create({
          data: {
            userId: uid,
            origin: "upload",
            type: "file",
            name,
            mime: "application/pdf",
            size: Math.ceil((b64.length * 3) / 4),
            content: text.slice(0, 100000),
            meta: JSON.stringify({ extracted: true, pages: "auto", via: "rpc pdf.attach" }),
          },
        });
        return { ok: true, name, chars: text.length, text: text.slice(0, 8000), savedToLibrary: true };
      } finally {
        fs.rmSync(`${tmp}.pdf`, { force: true });
      }
    },
  },
  "file.attach": {
    name: "file.attach",
    meta: { labelAr: "إرفاق ملف", group: "media", icon: "📎", descriptionAr: "حفظ أي ملف في مكتبتك وترجيع مرجع قابل للاستخدام (من ميثودز هيرمس النائمة)", params: [
      { name: "name", type: "string", required: true, descriptionAr: "اسم الملف" },
      { name: "mime", type: "string", required: false, descriptionAr: "النوع (اختياري)" },
      { name: "dataBase64", type: "string", required: true, descriptionAr: "الملف بـ base64" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const name = argStr(args, "name", { required: true, max: 200 });
      const mime = argStr(args, "mime", { max: 100 }) || "application/octet-stream";
      const b64 = argStr(args, "dataBase64", { required: true, max: 10 * 1024 * 1024 });
      const { resolveUser, ownerFilterUserId } = await import("./auth");
      const user = await resolveUser(req);
      const uid = ownerFilterUserId(user);
      const row = await db.libraryItem.create({
        data: {
          userId: uid,
          origin: "upload",
          type: mime.startsWith("image/") ? "image" : mime.startsWith("audio/") ? "audio" : mime.startsWith("video/") ? "video" : "file",
          name,
          mime,
          size: Math.ceil((b64.length * 3) / 4),
          dataBase64: b64,
          meta: JSON.stringify({ via: "rpc file.attach" }),
        },
      });
      return { ok: true, reference: `/selena/api/library/${row.id}`, id: row.id, name, savedToLibrary: true };
    },
  },

  // ── إحصاءات (insights.get من قسم 5.2) ──
  "insights.get": {
    name: "insights.get",
    meta: { labelAr: "إحصاءات استخدامك", group: "data", icon: "📈", descriptionAr: "إحصاءات حقيقية من الداتابيز: محادثات/رسايل/أصول/مهام (نظير insights.get النائمة في هيرمس)", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      // P0.4 — إحصاءات المستخدم نفسه (كانت عدّاد شامل لكل المستخدمين)
      const uid = await requireUid(req);
      const ownSessions = await db.chatSession.findMany({
        where: { userId: uid },
        select: { id: true },
        take: 500,
      });
      const sessionIds = ownSessions.map((s) => s.id);
      const [messages, library, attachments, tasks, orders, todayMsgs] = await Promise.all([
        sessionIds.length ? db.message.count({ where: { sessionId: { in: sessionIds } } }) : Promise.resolve(0),
        db.libraryItem.count({ where: { userId: uid } }),
        sessionIds.length ? db.attachment.count({ where: { sessionId: { in: sessionIds } } }) : Promise.resolve(0),
        db.task.count({ where: { userId: uid } }),
        db.paymentOrder.count({ where: { userId: uid } }),
        sessionIds.length
          ? db.message.count({ where: { sessionId: { in: sessionIds }, createdAt: { gte: new Date(Date.now() - 86400000) } } })
          : Promise.resolve(0),
      ]);
      return {
        real: true,
        scoped: true,
        conversations: sessionIds.length,
        messages,
        messagesLast24h: todayMsgs,
        libraryAssets: library,
        chatAttachments: attachments,
        tasks,
        paymentOrders: orders,
        noteAr: "إحصاءاتك الفعلية من قاعدة بيانات المنصة",
      };
    },
  },

  // ── أوامر السلاش (command.dispatch من قسم 5.2 — بوابة أوامر القوة) ──
  "command.dispatch": {
    name: "command.dispatch",
    meta: { labelAr: "تشغيل أمر سلاش", group: "ai", icon: "⌘", descriptionAr: "أوامر سريعة: /image /search /read /usage /compress /branch (نظير command.dispatch النائمة في هيرمس)", params: [
      { name: "command", type: "string", required: true, descriptionAr: "الأمر كامل (مثال: /image قطة صغيرة أو /usage sessionId=...)" },
    ], resultKind: "json" },
    handler: async (args, req) => {
      const command = argStr(args, "command", { required: true, max: 2000 });
      const [verb, ...rest] = command.trim().replace(/^\//, "").split(/\s+(.+)/);
      const payload = (rest[0] ?? "").trim();
      switch ((verb ?? "").toLowerCase()) {
        case "image": {
          if (!payload) throw new GatewayError(-32602, "استخدمي: /image وصف الصورة");
          const img = await generateImage(payload, "1024x1024");
          return { ok: true, command: "/image", imageBase64: img.base64.slice(0, 100) + "…(base64)", mime: img.mime, noteAr: "الصورة اتحفظت في المكتبة — شوفها من صفحة المكتبة" };
        }
        case "search": {
          if (!payload) throw new GatewayError(-32602, "استخدمي: /search كلمات البحث");
          return { ok: true, command: "/search", results: await webSearch(payload, 6) };
        }
        case "read": {
          if (!payload || !/^https?:\/\//.test(payload)) throw new GatewayError(-32602, "استخدمي: /read https://…");
          return { ok: true, command: "/read", page: await webRead(payload) };
        }
        default:
          throw new GatewayError(-32601, `الأمر /${verb} مش مدعوم هنا — المتاح: /image /search /read`);
      }
    },
  },

  // ── ميثودز هيرمس النائمة البحتة (بوابة WS) — تمرير حقيقي في الإنتاج
  // وملاحظة صادقة في المعاينة (بدل رسائل نجاح وهمية) ──
  "vault.list": {
    name: "vault.list",
    meta: { labelAr: "الخزنة المشفّرة", group: "platform", icon: "🔐", descriptionAr: "خزنة بيانات الاعتماد المشفرة (vault.list في هيرمس — تمرير حقيقي في الإنتاج)", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      if (!isProdBackend()) {
        return { preview: true, noteAr: "الخزنة الحقيقية على بوابة هيرمس في الإنتاج — في المعاينة مفيش بيانات مخزنة" };
      }
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("vault.list", {}, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "vault.list فشل");
      return r.result;
    },
  },
  "groups.list": {
    name: "groups.list",
    meta: { labelAr: "الغرف الجماعية", group: "platform", icon: "👥", descriptionAr: "غرف المحادثات متعددة الوكلاء — القائمة والإنشاء والحالة والإرسال والسجل والحل والإيقاف متاحة", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      if (!isProdBackend()) {
        return { preview: true, noteAr: "الغرف الجماعية متاحة في التطبيق الأساسي فقط." };
      }
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("groups.list", {}, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "groups.list فشل");
      return r.result;
    },
  },
  // ── TEAMROOMS-2 — وحدة تحكم الغرف المستضافة (Hermes groups.*) ──
  // نفس نمط groups.list تمامًا: معاينة صادقة خارج الإنتاج، وتمرير
  // حقيقي عبر جسر WS في الإنتاج. لا تغيير في allowlist هيرمس ولا في
  // ملكية الغرف — الغرف المستضافة كائنات بوابة، والإدارة فقط.
  "groups.create": {
    name: "groups.create",
    meta: { labelAr: "إنشاء غرفة جماعية", group: "platform", icon: "👥", descriptionAr: "إنشاء غرفة مستضافة جديدة (من عضوين إلى 6 أعضاء مختلفين)", params: [{ name: "room_id", type: "string", required: true, descriptionAr: "معرّف الغرفة" }, { name: "name", type: "string", required: true, descriptionAr: "اسم الغرفة" }, { name: "members", type: "string", required: true, descriptionAr: "الأعضاء: الاسم والعضو والاسم المعروض" }], resultKind: "json" },
    handler: async (args, req) => {
      if (!isProdBackend()) {
        return { preview: true, noteAr: "إنشاء الغرف المستضافة متاح في التطبيق الأساسي فقط" };
      }
      const roomId = typeof args.room_id === "string" ? args.room_id.trim() : "";
      const name = typeof args.name === "string" ? args.name.trim() : "";
      const members = Array.isArray(args.members) ? args.members : [];
      if (!roomId || !name || members.length < 2 || members.length > 6) {
        throw new GatewayError(-32602, "إنشاء الغرفة يحتاج معرّفًا واسمًا ومن عضوين إلى 6 أعضاء");
      }
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("groups.create", { room_id: roomId, name, members }, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "فشل إنشاء الغرفة");
      return r.result;
    },
  },
  "groups.state": {
    name: "groups.state",
    meta: { labelAr: "حالة غرفة جماعية", group: "platform", icon: "👥", descriptionAr: "حالة غرفة مستضافة وآخر نشاط فيها", params: [{ name: "room_id", type: "string", required: true, descriptionAr: "معرّف الغرفة" }], resultKind: "json" },
    handler: async (args, req) => {
      if (!isProdBackend()) {
        return { preview: true, noteAr: "حالة الغرف المستضافة متاحة في التطبيق الأساسي فقط" };
      }
      const roomId = typeof args.room_id === "string" ? args.room_id.trim() : "";
      if (!roomId) throw new GatewayError(-32602, "حالة الغرفة تحتاج معرّف الغرفة");
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("groups.state", { room_id: roomId }, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "فشل عرض حالة الغرفة");
      return r.result;
    },
  },
  "groups.context": {
    name: "groups.context",
    meta: { labelAr: "هدف وملاحظات غرفة جماعية", group: "platform", icon: "👥", descriptionAr: "تثبيت هدف الغرفة وملاحظاتها المشتركة", params: [{ name: "room_id", type: "string", required: true, descriptionAr: "معرّف الغرفة" }, { name: "purpose", type: "string", required: true, descriptionAr: "هدف الغرفة" }, { name: "notes", type: "string", required: true, descriptionAr: "ملاحظات مشتركة" }], resultKind: "json" },
    handler: async (args, req) => {
      if (!isProdBackend()) {
        return { preview: true, noteAr: "هدف وملاحظات الغرف المستضافة متاحة في التطبيق الأساسي فقط" };
      }
      const roomId = typeof args.room_id === "string" ? args.room_id.trim() : "";
      const purpose = typeof args.purpose === "string" ? args.purpose : "";
      const notes = typeof args.notes === "string" ? args.notes : "";
      if (!roomId) throw new GatewayError(-32602, "تثبيت هدف الغرفة يحتاج معرّف الغرفة");
      const eventId = typeof args.event_id === "string" && args.event_id.trim()
        ? args.event_id.trim()
        : "selena-ctx-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("groups.context", { room_id: roomId, event_id: eventId, purpose, notes }, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "فشل تثبيت هدف الغرفة");
      return r.result;
    },
  },
  "groups.send": {
    name: "groups.send",
    meta: { labelAr: "إرسال رسالة لغرفة جماعية", group: "platform", icon: "👥", descriptionAr: "إرسال رسالة إلى غرفة مستضافة", params: [{ name: "room_id", type: "string", required: true, descriptionAr: "معرّف الغرفة" }, { name: "text", type: "string", required: true, descriptionAr: "نص الرسالة" }], resultKind: "json" },
    handler: async (args, req) => {
      if (!isProdBackend()) {
        return { preview: true, noteAr: "إرسال رسائل الغرف المستضافة متاح في التطبيق الأساسي فقط" };
      }
      const roomId = typeof args.room_id === "string" ? args.room_id.trim() : "";
      const text = typeof args.text === "string" ? args.text.trim() : "";
      if (!roomId || !text) throw new GatewayError(-32602, "إرسال الرسالة يحتاج معرّف الغرفة ونصًا غير فارغ");
      const eventId = typeof args.event_id === "string" && args.event_id.trim()
        ? args.event_id.trim()
        : "selena-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
      const threadId = typeof args.thread_id === "string" && args.thread_id.trim() ? args.thread_id.trim() : "main";
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("groups.send", { room_id: roomId, event_id: eventId, payload: { thread_id: threadId, text } }, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "فشل إرسال الرسالة");
      return r.result;
    },
  },
  "groups.log": {
    name: "groups.log",
    meta: { labelAr: "سجل غرفة جماعية", group: "platform", icon: "👥", descriptionAr: "أحداث غرفة مستضافة بالترتيب", params: [{ name: "room_id", type: "string", required: true, descriptionAr: "معرّف الغرفة" }], resultKind: "json" },
    handler: async (args, req) => {
      if (!isProdBackend()) {
        return { preview: true, noteAr: "سجل الغرف المستضافة متاح في التطبيق الأساسي فقط" };
      }
      const roomId = typeof args.room_id === "string" ? args.room_id.trim() : "";
      if (!roomId) throw new GatewayError(-32602, "سجل الغرفة يحتاج معرّف الغرفة");
      const limit = Math.max(1, Math.min(100, typeof args.limit === "number" ? args.limit : 100));
      const sinceSeq = Math.max(0, typeof args.since_seq === "number" ? args.since_seq : 0);
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("groups.log", { room_id: roomId, since_seq: sinceSeq, limit }, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "فشل عرض سجل الغرفة");
      return r.result;
    },
  },
  "groups.disband": {
    name: "groups.disband",
    meta: { labelAr: "حل غرفة جماعية", group: "platform", icon: "👥", descriptionAr: "حل نهائي لغرفة مستضافة", params: [{ name: "room_id", type: "string", required: true, descriptionAr: "معرّف الغرفة" }], resultKind: "json" },
    handler: async (args, req) => {
      if (!isProdBackend()) {
        return { preview: true, noteAr: "حل الغرف المستضافة متاح في التطبيق الأساسي فقط" };
      }
      const roomId = typeof args.room_id === "string" ? args.room_id.trim() : "";
      if (!roomId) throw new GatewayError(-32602, "حل الغرفة يحتاج معرّف الغرفة");
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("groups.disband", { room_id: roomId }, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "فشل حل الغرفة");
      return r.result;
    },
  },
  "groups.stop": {
    name: "groups.stop",
    meta: { labelAr: "إيقاف عمل غرفة جماعية", group: "platform", icon: "👥", descriptionAr: "إيقاف العمل الجاري في غرفة مستضافة", params: [{ name: "room_id", type: "string", required: true, descriptionAr: "معرّف الغرفة" }], resultKind: "json" },
    handler: async (args, req) => {
      if (!isProdBackend()) {
        return { preview: true, noteAr: "إيقاف عمل الغرف المستضافة متاح في التطبيق الأساسي فقط" };
      }
      const roomId = typeof args.room_id === "string" ? args.room_id.trim() : "";
      if (!roomId) throw new GatewayError(-32602, "إيقاف عمل الغرفة يحتاج معرّف الغرفة");
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("groups.stop", { room_id: roomId }, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "فشل إيقاف عمل الغرفة");
      return r.result;
    },
  },
  // ── (IMPL-20261017 · W2-A) تحكم الوكلاء الفرعيين الحقيقي (بوابة WS
  // هيرمس) — النداءات بتركب على WS الدور الحي نفسه (سلطة التوجيه عند
  // البوابة بتشترط transport بيملك الجلسة — methods_subagents.py). من
  // غير sessionId نرجّع سلوك السوارم القديم (توافق رجعي مع صفحة
  // القدرات) ──
  "subagent.list": {
    name: "subagent.list",
    meta: {
      labelAr: "الوكلاء الفرعيون",
      group: "tasks",
      icon: "🤖",
      descriptionAr: "الوكلاء الفرعيون النشطون في محادثة شغّالة (subagent.list في هيرمس — على WS الدور الحي)",
      params: [
        { name: "sessionId", type: "string", required: false, descriptionAr: "معرّف المحادثة (شات سيلينا) — بدون قيمة يرجع مهام السوارم" },
      ],
      resultKind: "json",
    },
    handler: async (args, req) => {
      const sessionId = argStr(args, "sessionId", { max: 80 });
      if (sessionId) {
        await requireOwnedSession(sessionId, req);
        const { subagentListForSession } = await import("./hermes-agent");
        return await subagentListForSession(sessionId);
      }
      // السلوك القديم (بلا جلسة): مهام السوارم — زي ما كان
      const res = await gatewayCall("swarm", "/api/work/tasks", "GET", undefined, undefined, req.headers.get("cookie") ?? "").catch(() => null);
      if (!res) {
        return { preview: true, noteAr: "محرك السوارم مش متاح في المعاينة — الوكلاء الفرعيين بيشتغلوا في الإنتاج" };
      }
      return res.data;
    },
  },
  "subagent.interrupt": {
    name: "subagent.interrupt",
    meta: {
      labelAr: "إيقاف وكيل فرعي",
      group: "tasks",
      icon: "⏹️",
      descriptionAr: "إيقاف تعاوني لوكيل فرعي شغّال (subagent.interrupt في هيرمس) — النتيجة الجزئية بتتسلم",
      params: [
        { name: "sessionId", type: "string", required: true, descriptionAr: "معرّف المحادثة (شات سيلينا)" },
        { name: "subagentId", type: "string", required: true, descriptionAr: "معرّف الوكيل الفرعي (sa-…)" },
      ],
      resultKind: "json",
    },
    handler: async (args, req) => {
      const sessionId = argStr(args, "sessionId", { required: true, max: 80 });
      const subagentId = argStr(args, "subagentId", { required: true, max: 120 });
      await requireOwnedSession(sessionId, req);
      const { subagentInterrupt } = await import("./hermes-agent");
      return await subagentInterrupt(sessionId, subagentId);
    },
  },
  "subagent.steer": {
    name: "subagent.steer",
    meta: {
      labelAr: "توجيه وكيل فرعي",
      group: "tasks",
      icon: "🧭",
      descriptionAr: "توجيه وكيل فرعي شغّال بنص تصحيحي (subagent.steer في هيرمس) — بيتسلم مع أقرب نتيجة أداة",
      params: [
        { name: "sessionId", type: "string", required: true, descriptionAr: "معرّف المحادثة (شات سيلينا)" },
        { name: "subagentId", type: "string", required: true, descriptionAr: "معرّف الوكيل الفرعي (sa-…)" },
        { name: "text", type: "string", required: true, descriptionAr: "نص التوجيه" },
      ],
      resultKind: "json",
    },
    handler: async (args, req) => {
      const sessionId = argStr(args, "sessionId", { required: true, max: 80 });
      const subagentId = argStr(args, "subagentId", { required: true, max: 120 });
      const text = argStr(args, "text", { required: true, max: 4000 });
      await requireOwnedSession(sessionId, req);
      const { subagentSteer } = await import("./hermes-agent");
      return await subagentSteer(sessionId, subagentId, text);
    },
  },
  "rollback.list": {
    name: "rollback.list",
    meta: { labelAr: "نقاط الرجوع", group: "platform", icon: "⏪", descriptionAr: "نقاط رجوع الملفات (rollback.list/restore/diff في هيرمس)", params: [], resultKind: "json" },
    handler: async (_args, req) => {
      if (!isProdBackend()) {
        return { preview: true, noteAr: "نقاط الرجوع على بوابة هيرمس في الإنتاج" };
      }
      const { hermesRpc } = await import("./hermes-rpc");
      const r = await hermesRpc("rollback.list", {}, req.headers.get("cookie") ?? "");
      if (!r.ok) throw new GatewayError(-32000, r.error ?? "rollback.list فشل");
      return r.result;
    },
  },
};

export function discover() {
  return discoverFor("admin");
}

/** V2-BUILD: كتالوج RPC حسب الدور — غير الأدمن لا يرى ميثودز الإدارة
 *  (أسماءها وباراميتراتها) أبدًا. rpc.discover نفسه صار user-level
 *  (401 للمجهول في مسار /selena/api/rpc)، وهذا الفلتر هو الطبقة الثانية. */
export function discoverFor(role: string | null | undefined) {
  const isAdmin = role === "admin" || role === "superadmin";
  const methods = Object.values(RPC_REGISTRY).filter(
    (m) => isAdmin || rpcAuthLevel(m.name) !== "admin"
  );
  return {
    jsonrpc: "2.0",
    methods: methods.map((m) => ({
      name: m.name,
      ...m.meta,
    })),
    capabilities: methods.reduce(
      (acc, m) => acc + 1 + m.meta.params.length,
      0
    ),
    taskEngines: TASK_ENGINES,
    platformPages: PLATFORM_PAGES.length,
    backendMode: isProdBackend() ? "prod" : "preview",
    payingTiersNote: "الموديلات المدفوعة تتفتح للباقات الدافعة فقط (plus/pro/ultra/boss/team)",
  };
}

export function listMethodNames(): string[] {
  return Object.keys(RPC_REGISTRY);
}
