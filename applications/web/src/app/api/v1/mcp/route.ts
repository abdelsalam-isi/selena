// ═══════════════════════════════════════════════════════════════════
// SELENA MCB/MCP SERVER — سيلينا كمزوّد قدرات (2026-10-17).
//
// خادم MCP (Model Context Protocol — Streamable HTTP) بي exposing
// قدرات سيلينا كأدوات قابلة للاكتشاف من أي تطبيق/وكيل متوافق:
// Claude Desktop · Hermes Mobile · منصات الوكلاء · أنظمة داخلية.
//
// البروتوكول مختلف عن الـREST عن قصد (أمر المالك: لا تدمج
// الاثنين بشكل سطحي): REST = واجهة منتجات. MCP = اكتشاف واستخدام
// أصيل للقدرات بواجهة أدوات (tools) مع schemas — للأنظمة الوكيلة.
//
// المصادقة: نفس مفتاح الـAPI (scope: mcp). كل أداة بتتحقق من
// scope-ها الخاص — الباقة والعزل والفوترة من نظام الإنتاج نفسه.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateApiRequest, type ApiCaller } from "@/lib/selena/api-auth";
import { MODEL_ROSTER } from "@/lib/selena/models";
import { listUserFiles } from "@/lib/selena/user-files";
import { verifyApiKeyLocally, type ApiScope } from "@/lib/selena/api-keys";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PROTOCOL_VERSION = "2025-06-18";
const SERVER_INFO = { name: "selena", title: "Selena — AI Platform", version: "1.0.0" };

// ─── أدوات MCB — كل أداة: scope + schema + منفّذ ─────────────────────
interface McpTool {
  name: string;
  title: string;
  description: string;
  scope: ApiScope;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>, caller: ApiCaller) => Promise<string>;
}

const TOOLS: McpTool[] = [
  {
    name: "selena_chat",
    title: "محادثة سيلينا",
    description: "يرسل رسالة إلى سيلينا ويرجّع الرد الكامل (نفس قدرة المحادثة الحقيقية — أدوات+ذاكرة). الرسائل الطويلة ترجع مقتطعة.",
    scope: "chat",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", description: "نص الرسالة (عربي أو أي لغة)" },
        mode: { type: "string", enum: ["chat", "fast", "work"], description: "chat=سريع · fast=فوري خفيف · work=الوكيل الكامل (أدوات/مهارات)" },
      },
      required: ["message"],
    },
    handler: async (args, caller) => {
      const message = String(args.message ?? "").trim();
      if (!message) return "message مطلوب";
      const mode = args.mode === "work" ? "work" : args.mode === "fast" ? "fast" : "chat";
      // نستدعي نفس منطق /api/v1/chat داخليًا (fetch داخلي مع نفس المفتاح)
      const res = await fetch(new URL("/api/v1/chat", absoluteBase()), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${caller.apiKey}` },
        body: JSON.stringify({ message, mode, stream: false, waitTimeoutSec: 240 }),
        signal: AbortSignal.timeout(290_000),
      }).catch(() => null);
      if (!res || !res.ok) {
        const detail = res ? await res.text().catch(() => "") : "network";
        return `تعذر تنفيذ المحادثة (${res?.status ?? "network"}): ${detail.slice(0, 300)}`;
      }
      const j = (await res.json().catch(() => ({}))) as { content?: string; status?: string; error?: { message?: string } };
      if (j.error) return `فشل: ${j.error.message ?? "غير معروف"}`;
      return String(j.content ?? "").slice(0, 12000) || "(رد فاضي)";
    },
  },
  {
    name: "selena_models",
    title: "موديلات سيلينا",
    description: "قائمة الموديلات المتاحة لحساب صاحب المفتاح (خاضعة للباقة).",
    scope: "models",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      const rows = MODEL_ROSTER.map((m) => `- ${m.id || "smart-rotation"} (${m.name})${m.paidOnly ? " — مدفوع" : ""}`);
      return `الموديلات:\n${rows.join("\n")}\nالباقة تحكم المتاح — الاختيار يخضع لنفس القواعد.`;
    },
  },
  {
    name: "selena_files_list",
    title: "ملفات المستخدم",
    description: "قائمة ملفات صاحب المفتاح (عزل كامل — ملفاته فقط).",
    scope: "files",
    inputSchema: {
      type: "object",
      properties: { category: { type: "string", enum: ["uploads", "generated", "library", "downloads"] } },
    },
    handler: async (args, caller) => {
      const files = await listUserFiles(String(caller.user.userId), {
        category: typeof args.category === "string" ? (args.category as "uploads") : undefined,
      });
      if (!files.length) return "لا توجد ملفات.";
      return `الملفات (${files.length}):\n${files.slice(0, 50).map((f) => `- ${f.name} (${f.mime}, ${f.size}B)`).join("\n")}`;
    },
  },
  {
    name: "selena_memory_list",
    title: "ذاكرة الحساب",
    description: "ملاحظات ذاكرة صاحب المفتاح (اللي الوكيل بيكتبها + إضافاته).",
    scope: "memory",
    inputSchema: { type: "object", properties: { limit: { type: "number", description: "أقصى عدد (افتراضي 50)" } } },
    handler: async (args, caller) => {
      const rows = await db.memoryNote.findMany({
        where: { userId: String(caller.user.userId) },
        orderBy: { createdAt: "desc" },
        take: Math.min(Math.max(Number(args.limit) || 50, 1), 200),
      });
      if (!rows.length) return "الذاكرة فاضية.";
      return rows.map((r) => `- [${r.topic ?? "ملاحظة"}] ${r.content.slice(0, 200)}`).join("\n");
    },
  },
  {
    name: "selena_memory_add",
    title: "إضافة للذاكرة",
    description: "يضيف ملاحظة لذاكرة صاحب المفتاح (بيظهر في سياق المحادثات التالية).",
    scope: "memory",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "تصنيف قصير" },
        content: { type: "string", description: "الملاحظة" },
      },
      required: ["content"],
    },
    handler: async (args, caller) => {
      const content = String(args.content ?? "").trim().slice(0, 4000);
      if (!content) return "content مطلوب";
      const row = await db.memoryNote.create({
        data: {
          userId: String(caller.user.userId),
          topic: String(args.topic ?? "MCP").slice(0, 120),
          content,
          origin: "user",
        },
      });
      return `تمت الإضافة (id: ${row.id})`;
    },
  },
  {
    name: "selena_subscription",
    title: "الباقة والصلاحيات",
    description: "باقة صاحب المفتاح ورصيده وحدوده الحالية.",
    scope: "subscriptions",
    inputSchema: { type: "object", properties: {} },
    handler: async (_args, caller) => {
      const u = caller.user;
      return `الباقة: ${u.plan} · دافع: ${u.paying ? "نعم" : "لا"} · رصيد: ${u.credits ?? "—"} · متاح اليوم: ${u.dailyLeft ?? "—"} · متاح إجمالًا: ${u.usesLeft ?? "—"}`;
    },
  },
  {
    name: "selena_usage",
    title: "الاستهلاك",
    description: "إحصاءات استهلاك صاحب المفتاح (آخر 7 أيام).",
    scope: "usage",
    inputSchema: { type: "object", properties: {} },
    handler: async (_args, caller) => {
      const since = new Date(Date.now() - 7 * 86400000);
      const rows = await db.creditUsage.groupBy({
        by: ["action"],
        where: { userId: String(caller.user.userId), createdAt: { gte: since } },
        _count: { _all: true },
      });
      if (!rows.length) return "لا استخدام في آخر 7 أيام.";
      return `آخر ٧ أيام:\n${rows.map((r) => `- ${r.action}: ${r._count._all}`).join("\n")}`;
    },
  },
];

function absoluteBase(): string {
  return process.env.SELENA_PUBLIC_BASE || "http://127.0.0.1:3000";
}

// ─── JSON-RPC ─────────────────────────────────────────────────────────
interface JsonRpcRequest {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
}

function rpcResult(id: number | string | null, result: unknown) {
  return NextResponse.json({ jsonrpc: "2.0", id, result }, { headers: { "Cache-Control": "no-store" } });
}
function rpcError(id: number | string | null, code: number, message: string) {
  return NextResponse.json(
    { jsonrpc: "2.0", id, error: { code, message } },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as JsonRpcRequest | null;
  if (!body || typeof body.method !== "string") {
    return rpcError(null, -32600, "Invalid Request");
  }
  const id = body.id ?? null;
  const isNotification = body.id === undefined || body.id === null;

  // المصادقة: مفتاح API + scope mcp (الاستثناء: initialize بيرد بمعلو-
  // مات الخادم العامة قبل التحقق — نفس سلوك معظم خوادم MCP العامة؟
  // لا — نتحقق دائمًا حتى في initialize: الأصل fail-closed)
  const auth = await authenticateApiRequest(req, "mcp", "general");
  if (!auth.ok) {
    return rpcError(id, -32001, `MCB auth: ${auth.message}`);
  }
  const { caller } = auth;

  switch (body.method) {
    case "initialize": {
      return rpcResult(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions:
          "خادم قدرات سيلينا — استخدم tools/list لاكتشاف الأدوات المتاحة لمفتاحك (خاضعة لـscopes المفتاح وباقة الحساب).",
      });
    }
    case "notifications/initialized":
    case "notifications/cancelled": {
      return new NextResponse(null, { status: 202 });
    }
    case "ping": {
      return rpcResult(id, {});
    }
    case "tools/list": {
      // الأدوات اللي scope-ها متاح للمفتاح ده فقط
      const visible = TOOLS.filter((t) => caller.principal.scopes.includes(t.scope));
      return rpcResult(id, {
        tools: visible.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      });
    }
    case "tools/call": {
      const params = body.params ?? {};
      const name = String(params.name ?? "");
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${name}`);
      // scope الأداة نفسها (أعمق من scope mcp)
      if (!caller.principal.scopes.includes(tool.scope)) {
        return rpcResult(id, {
          content: [{ type: "text", text: `الأداة «${tool.name}» محتاجة scope «${tool.scope}» — غير متاحة للمفتاح ده` }],
          isError: true,
        });
      }
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      try {
        const text = await tool.handler(args, caller);
        return rpcResult(id, { content: [{ type: "text", text }], isError: false });
      } catch (err) {
        return rpcResult(id, {
          content: [{ type: "text", text: `فشل تنفيذ الأداة: ${(err as Error).message ?? err}` }],
          isError: true,
        });
      }
    }
    default: {
      if (isNotification) return new NextResponse(null, { status: 202 });
      return rpcError(id, -32601, `Method not found: ${body.method}`);
    }
  }
}

// GET — بطاقة تعريف للخادم (لاكتشاف المتصفح/التشخيص).
// بدون مفتاح: الحد الأدنى فقط (لا تسريب كتالوج الأدوات للعامة).
// بمفتاح صالح بـscope mcp: البطاقة الكاملة بالأدوات.
export async function GET(req: NextRequest) {
  // تحقق خفيف (بلا سَكّ جلسة/حدود/عدّ استخدام — ده GET تشخيصي)
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  const token = m ? m[1].trim() : "";
  let authorized = false;
  // AUDIT-B: keep the authorized principal — the full card below must
  // list only tools this key's scopes allow (same filter as tools/list),
  // not the whole catalog to any key that merely holds scope mcp.
  let authorizedScopes: string[] = [];
  if (token.startsWith("sk-selena-")) {
    const principal = await verifyApiKeyLocally(token).catch(() => null);
    authorized = !!principal && principal.scopes.includes("mcp");
    if (authorized && principal) authorizedScopes = principal.scopes;
  }
  if (!authorized) {
    return NextResponse.json(
      {
        server: SERVER_INFO,
        protocol: "MCP (Model Context Protocol) — Streamable HTTP",
        endpoint: "/api/v1/mcp",
        transport: "POST JSON-RPC 2.0 (Accept: application/json, text/event-stream)",
        auth: "required",
        message: "البطاقة الكاملة (كتالوج الأدوات) تتطلب مفتاح API بصلاحية mcp — أنشئ مفتاحك من صفحة المطوّرين في واجهة سيلينا (القائمة ← المطوّرون)",
        methods: ["initialize", "notifications/initialized", "ping", "tools/list", "tools/call"],
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
  return NextResponse.json(
    {
      server: SERVER_INFO,
      protocol: "MCP (Model Context Protocol) — Streamable HTTP",
      endpoint: "/api/v1/mcp",
      transport: "POST JSON-RPC 2.0 (Accept: application/json, text/event-stream)",
      auth: "Authorization: Bearer <Selena API key> (scope: mcp)",
      methods: ["initialize", "notifications/initialized", "ping", "tools/list", "tools/call"],
      tools: TOOLS.filter((t) => authorizedScopes.includes(t.scope)).map((t) => ({ name: t.name, scope: t.scope, description: t.description })),
      note: "الأدوات المعروضة لك تعتمد على scopes مفتاحك — والباقة تحكم كل شيء.",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
