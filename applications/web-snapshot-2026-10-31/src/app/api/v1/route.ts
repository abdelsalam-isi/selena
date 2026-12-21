// ═══════════════════════════════════════════════════════════════════
// /api/v1 — مستكشف الـAPI الرسمي لسيلينا (بدون مصادقة — عناوين عامة).
// وثيقة الاكتشاف: الإصدار، المصادقة، الـendpoints، الـscopes، الحدود.
// v2 لاحقًا = /api/v2 بدون كسر v1 أبدًا.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from "next/server";
import { API_SCOPES, SCOPE_DESCRIPTIONS } from "@/lib/selena/api-keys";
import { API_RATE_LIMITS } from "@/lib/selena/api-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      name: "Selena API",
      version: "v1",
      versions: { v1: "stable", v2: null },
      authentication: {
        type: "bearer",
        header: "Authorization: Bearer sk-selena-v1-…",
        where: "أنشئ المفتاح من: سيلينا ← القائمة ← المطوّرون (Developer/API)",
        note: "المفتاح وارث صلاحيات حسابك فقط — الباقة تحكم الموديلات والحدود والعزل.",
      },
      responseFormat: "JSON (UTF-8) · الأخطاء: {error:{code,message}}",
      rateLimits: {
        perKey: {
          general: `${API_RATE_LIMITS.general.limit}/دقيقة`,
          chat: `${API_RATE_LIMITS.chat.limit}/دقيقة`,
          upload: `${API_RATE_LIMITS.upload.limit}/دقيقة`,
        },
      },
      scopes: Object.fromEntries(API_SCOPES.map((s) => [s, SCOPE_DESCRIPTIONS[s]])),
      endpoints: [
        { method: "GET", path: "/api/v1", scope: null, description: "هذه الوثيقة (اكتشاف)" },
        { method: "GET", path: "/api/v1/me", scope: "usage", description: "هوية المفتاح + الباقة + الحدود" },
        { method: "GET", path: "/api/v1/models", scope: "models", description: "الموديلات المتاحة لباقة المستخدم" },
        { method: "POST", path: "/api/v1/chat", scope: "chat", description: "دور محادثة كامل (أدوات+ذاكرة) — stream:false → JSON" },
        { method: "POST", path: "/api/v1/chat", scope: "chat", description: "Streaming — stream:true → text/event-stream (SSE)" },
        { method: "GET", path: "/api/v1/chat/stream?messageId=", scope: "chat", description: "استئناف بث رسالة (reconnect)" },
        { method: "GET", path: "/api/v1/conversations", scope: "conversations", description: "محادثات واجهة سيلينا + رسائلها" },
        { method: "GET", path: "/api/v1/sessions", scope: "sessions", description: "جلسات الوكيل الحقيقية (هيرمس)" },
        { method: "GET", path: "/api/v1/sessions/{id}", scope: "sessions", description: "تفاصيل جلسة + رسائلها" },
        { method: "GET", path: "/api/v1/files", scope: "files", description: "ملفات المستخدم (رفع/مولّد/مكتبة/تنزيلات)" },
        { method: "POST", path: "/api/v1/files", scope: "files", description: "رفع ملف (JSON base64) لمساحة المستخدم" },
        { method: "GET", path: "/api/v1/files/{id}", scope: "files", description: "ميتاداتا ملف" },
        { method: "GET", path: "/api/v1/files/{id}/content", scope: "files", description: "تنزيل محتوى الملف" },
        { method: "GET", path: "/api/v1/memory", scope: "memory", description: "ذاكرة الحساب (ملاحظات الوكيل+المستخدم)" },
        { method: "POST", path: "/api/v1/memory", scope: "memory", description: "إضافة ملاحظة للذاكرة" },
        { method: "DELETE", path: "/api/v1/memory/{id}", scope: "memory", description: "حذف ملاحظة" },
        { method: "GET", path: "/api/v1/usage", scope: "usage", description: "استهلاك المستخدم وإحصاءاته" },
        { method: "GET", path: "/api/v1/subscriptions", scope: "subscriptions", description: "الباقة الحالية والصلاحيات" },
        { method: "GET", path: "/api/v1/tasks", scope: "tasks", description: "المهام المجدولة" },
        { method: "POST", path: "/api/v1/vision", scope: "vision", description: "تحليل صورة (base64) وصف/استخراج" },
        { method: "POST", path: "/api/v1/transcribe", scope: "voice", description: "تحويل كلام لنص (STT)" },
        { method: "POST", path: "/api/v1/mcp", scope: "mcp", description: "خادم MCB/MCP — اكتشاف قدرات سيلينا كأدوات (JSON-RPC)" },
        { method: "POST", path: "/api/v1/chat/completions", scope: "chat", description: "OpenAI-compatible — نفس /api/v1/chat بشكل OpenAI Chat Completions (stream:true → SSE chunks + [DONE])" },
      ],
      streaming: {
        how: "POST /api/v1/chat (أو /api/v1/chat/completions) مع stream:true",
        format: "text/event-stream — أحداث: delta (نص متراكم) · thinking · tools · done · error",
        formatOpenAi: "/api/v1/chat/completions?stream=true → OpenAI chunks (delta.content) ثم data: [DONE]",
        reconnect: "GET /api/v1/chat/stream?messageId=… (نفس المفتاح)",
      },
      mcb: {
        protocol: "MCP (Model Context Protocol) — Streamable HTTP",
        endpoint: "/api/v1/mcp",
        auth: "نفس مفتاح الـAPI (scope: mcp)",
        for: "أي تطبيق/وكيل متوافق مع MCP يكتشف قدرات سيلينا ويستخدمها كأدوات",
      },
      compatibility: {
        backwards: "v1 يظل ثابتًا — الإضافات الجديدة تأتي endpoints جديدة أو /api/v2",
        openai: {
          base_url: "https://selena.example.com/api/v1",
          chat_completions: "/api/v1/chat/completions",
          models: "/api/v1/models (object/data بشكل OpenAI)",
          auth: "نفس مفتاح الـAPI — Authorization: Bearer sk-selena-v1-…",
          note: "أي عميل OpenAI يشتغل بـ base_url ده مباشرة — نفس الباقة/الفوترة/العزل. max_tokens/temperature تُقبل وتُتجاهل، وusage تقديرية.",
        },
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
