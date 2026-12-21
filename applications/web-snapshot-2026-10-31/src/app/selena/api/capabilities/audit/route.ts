import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import { isProdBackend } from "@/lib/selena/llm";
import { RPC_REGISTRY } from "@/lib/selena/rpc-registry";
import { rpcInventorySummary } from "@/lib/selena/rpc-inventory";
import { TOOL_LABELS, WORK_ONLY_TOOLS } from "@/lib/selena/tools";
import { MODEL_ROSTER, allowedModels, TASK_ENGINES } from "@/lib/selena/models";
import { PLATFORM_PAGES } from "@/lib/selena/platform-pages";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// GET /selena/api/capabilities/audit — جرد القدرات بأرقام موثقة المصدر
// (أمر المالك نقطة ٢٣ — بعد جرد V29-CORE للإنتاج).
//
// القاعدة الذهبية: كل رقم له مصدر مكتوب + علم live صادق:
//   • live = true  → الرقم محسوب دلوقتي من runtime البيئة دي (سجل
//     RPC / TOOL_LABELS / MODEL_ROSTER / DB) — verifiedAt = وقت النداء.
//   • live = false → رقم موثق من جرد الإنتاج (٢٠٢٦-٠٩-٢٧ — V29-CORE)
//     أو ثابت موثق في كتالوج سيلينا — verifiedAt = تاريخ الجرد.
//   • value = null → «غير متحقق» (NOT VERIFIED) — ممنوع ادعاء رقم.
// أدمن فقط (نفس نمط admin/files: resolveUser + role check).
// ═══════════════════════════════════════════════════════════════════

// تاريخ جرد الإنتاج الموثق (V29-CORE — قراءة مباشرة من ملفات هرمس)
const PROD_AUDIT_DATE = "2026-09-27";

// ─── عقد الخرج (مرآة الأنواع في صفحة capability-audit.tsx) ─────────
interface AuditCell {
  value: number | null; // null = NOT VERIFIED
  source: string; // المصدر الحرفي (نص كامل)
  sourceShort: string; // شارة المصدر المختصرة
  live: boolean;
  verifiedAt: string | null;
  noteAr?: string;
}

interface AuditRow {
  key: string;
  labelAr: string;
  labelEn: string;
  icon: string;
  total: AuditCell;
  enabledExposed: AuditCell;
  callable: AuditCell;
  executed: AuditCell;
  failed: AuditCell;
  blocked: AuditCell;
  notVerified: AuditCell;
  noteAr?: string;
}

interface NumberedItem {
  key: string;
  labelAr: string;
  value: number;
  source: string;
  sourceShort: string;
  live: boolean;
  verifiedAt: string | null;
  noteAr?: string;
}

// ─── صنّاع الخلايا ─────────────────────────────────────────────────
const NV = (): AuditCell => ({
  value: null,
  source: "مفيش مصدر موثق للرقم ده في الجرد — NOT VERIFIED",
  sourceShort: "—",
  live: false,
  verifiedAt: null,
});

const now = () => new Date().toISOString();

const prodCell = (value: number, source: string, sourceShort: string, noteAr?: string): AuditCell => ({
  value,
  source,
  sourceShort,
  live: false,
  verifiedAt: PROD_AUDIT_DATE,
  noteAr,
});

const liveCell = (value: number, source: string, sourceShort: string, noteAr?: string): AuditCell => ({
  value,
  source,
  sourceShort,
  live: true,
  verifiedAt: now(),
  noteAr,
});

/** رقم موثق من قراءة كود/دليل — مش runtime ومش جرد إنتاج (بدون تاريخ جرد) */
const docCell = (value: number, source: string, sourceShort: string, noteAr?: string): AuditCell => ({
  value,
  source,
  sourceShort,
  live: false,
  verifiedAt: null,
  noteAr,
});

// ─── عدّ المهارات المعلّمة من المستخدمين (DB حي) ───────────────────
async function countUserTaughtSkills(): Promise<number> {
  try {
    const row = await db.setting.findUnique({ where: { key: "skills.user_taught" } });
    if (!row?.value) return 0;
    const parsed = JSON.parse(row.value) as unknown;
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

// ─── إحصائيات كتالوج سيلينا (skills/MCP) ──────────────────────────
// السندبوكس: الثوابت الموثقة في مساراتها (live=false بصدق).
// الإنتاج: اكتشاف حي من داشبورد المنصة (نفس نمط مسارات skills/mcp).
const SKILLS_CATALOG_TOTAL = 8221;
const SKILLS_CATALOG_ACTIVE = 181;
const MCP_CATALOG_TOTAL = 322;
const MCP_CATALOG_ACTIVE = 181;

interface CatalogCount {
  total: number;
  active: number;
  live: boolean;
  source: string;
}

function pickCounts(d: Record<string, unknown>): { total?: number; active?: number } {
  const c = (d.counts ?? d.stats) as Record<string, unknown> | undefined;
  const num = (v: unknown): number | undefined =>
    typeof v === "number" && Number.isFinite(v) ? v : undefined;
  return {
    total: num(c?.total) ?? num(d.total) ?? num(d.count),
    active: num(c?.active) ?? num(c?.connected) ?? num(d.active),
  };
}

async function catalogCounts(
  cookie: string
): Promise<{ skills: CatalogCount; mcp: CatalogCount }> {
  const skills: CatalogCount = {
    total: SKILLS_CATALOG_TOTAL,
    active: SKILLS_CATALOG_ACTIVE,
    live: false,
    source: "كتالوج سيلينا — /selena/api/skills (ثابت موثق)",
  };
  const mcp: CatalogCount = {
    total: MCP_CATALOG_TOTAL,
    active: MCP_CATALOG_ACTIVE,
    live: false,
    source: "كتالوج سيلينا — /selena/api/mcp (ثابت موثق)",
  };
  if (!isProdBackend()) return { skills, mcp };
  try {
    const { gatewayCall } = await import("@/lib/selena/gateway");
    try {
      const res = await gatewayCall("dashboard", "/api/skills", "GET", undefined, undefined, cookie);
      if (res.ok) {
        const c = pickCounts((res.data ?? {}) as Record<string, unknown>);
        if (c.total !== undefined || c.active !== undefined) {
          skills.total = c.total ?? skills.total;
          skills.active = c.active ?? skills.active;
          skills.live = true;
          skills.source = "dashboard /api/skills (live)";
        }
      }
    } catch {
      // fallback: الثابت الموثق
    }
    try {
      const res = await gatewayCall("dashboard", "/api/mcp/servers", "GET", undefined, undefined, cookie);
      if (res.ok) {
        const c = pickCounts((res.data ?? {}) as Record<string, unknown>);
        if (c.total !== undefined || c.active !== undefined) {
          mcp.total = c.total ?? mcp.total;
          mcp.active = c.active ?? mcp.active;
          mcp.live = true;
          mcp.source = "dashboard /api/mcp/servers (live)";
        }
      }
    } catch {
      // fallback: الثابت الموثق
    }
  } catch {
    // gateway مش متاح — نكمل بالثوابت الموثقة
  }
  return { skills, mcp };
}

// ─── GET ──────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated || (user.role !== "admin" && user.role !== "superadmin")) {
    return NextResponse.json(
      { error: { code: 403, message: "جرد القدرات للإدارة بس" } },
      { status: 403 }
    );
  }

  const generatedAt = now();
  const isProd = isProdBackend();

  // ── الأرقام الحية من runtime البيئة الحالية ──
  const rpcCount = Object.keys(RPC_REGISTRY).length;
  const inv = rpcInventorySummary();
  const toolNames = Object.keys(TOOL_LABELS);
  const toolsTotal = toolNames.length;
  const toolsWorkOnly = toolNames.filter((t) => WORK_ONLY_TOOLS.has(t)).length;
  const toolsCallable = toolsTotal - toolsWorkOnly;
  const providerSet = new Set(MODEL_ROSTER.map((m) => m.provider || "openrouter"));
  const rosterLen = MODEL_ROSTER.length;
  const allowedLen = allowedModels(user.plan ?? "free").length;
  const pagesCount = PLATFORM_PAGES.length;
  const enginesCount = TASK_ENGINES.length;
  const userTaught = await countUserTaughtSkills();
  const catalog = await catalogCounts(req.headers.get("cookie") ?? "");

  const catalogCell = (c: CatalogCount, stat: "total" | "active", noteAr?: string): AuditCell => ({
    value: c[stat],
    source: `${c.source} — stats.${stat}`,
    sourceShort: "كتالوج سيلينا",
    live: c.live,
    verifiedAt: c.live ? generatedAt : null,
    noteAr,
  });

  // ── الصفوف الرئيسية (كل رقم بمصدره) ──
  const rows: AuditRow[] = [
    {
      key: "skills",
      labelAr: "المهارات",
      labelEn: "Skills",
      icon: "🎯",
      total: prodCell(
        8556,
        "find /home/selena/.hermes/skills — 8,556 SKILL.md على قرص هرمس (جرد V29-CORE)",
        "قرص هرمس",
        "على هرمس الإنتاج — منفصلة عن كتالوج سيلينا"
      ),
      enabledExposed: catalogCell(catalog.skills, "active", "«Selena exposed»"),
      callable: NV(),
      executed: NV(),
      failed: NV(),
      blocked: prodCell(
        5,
        "config.yaml skills.disabled — (apple-notes, apple-reminders, chronos, findmy, imessage)",
        "config.yaml",
        "معطّلة كليًا في إعدادات هرمس"
      ),
      notVerified: prodCell(
        8556,
        "محسوبة: 8,556 − (تنفيذ موثق بالاسم = 0) — مفيش تنفيذ موثق لمهارة فردية في الجرد",
        "—"
      ),
      noteAr: "+24 optional skills في /usr/local/lib/hermes-agent/optional-skills (خارج رقم القرص)",
    },
    {
      key: "tools",
      labelAr: "الأدوات",
      labelEn: "Tools",
      icon: "🔧",
      total: prodCell(
        95,
        "toolsets.py TOOLSETS — 95 أداة فريدة على هرمس الإنتاج (جرد V29-CORE)",
        "toolsets.py"
      ),
      enabledExposed: liveCell(
        toolsTotal,
        "سجل أدوات وكيل سيلينا TOOL_LABELS — عدّ حي وقت النداء («Selena exposed»)",
        "Selena runtime"
      ),
      callable: liveCell(
        toolsCallable,
        `TOOL_LABELS − WORK_ONLY_TOOLS — عدّ حي (${toolsTotal} − ${toolsWorkOnly} أدوات وضع الشغل بس: terminal_run, browser_action)`,
        "Selena runtime"
      ),
      executed: NV(),
      failed: NV(),
      blocked: NV(),
      notVerified: prodCell(
        95,
        "محسوبة: مفيش تنفيذ موثق لأداة هرمس فردية في الجرد",
        "—"
      ),
    },
    {
      key: "toolsets",
      labelAr: "أطقم الأدوات",
      labelEn: "Toolsets",
      icon: "🧰",
      total: prodCell(
        61,
        "toolsets.py TOOLSETS — 61 toolset على هرمس الإنتاج (جرد V29-CORE)",
        "toolsets.py"
      ),
      enabledExposed: NV(),
      callable: NV(),
      executed: NV(),
      failed: NV(),
      blocked: NV(),
      notVerified: NV(),
    },
    {
      key: "mcp",
      labelAr: "سيرفرات MCP",
      labelEn: "MCP Servers",
      icon: "🌐",
      total: prodCell(
        383,
        "config.yaml mcp_servers — 383 سيرفر على هرمس الإنتاج (جرد V29-CORE)",
        "config.yaml"
      ),
      enabledExposed: catalogCell(catalog.mcp, "active", "«Selena exposed» — على هرمس: 241 enabled من config.yaml"),
      callable: NV(),
      executed: NV(),
      failed: NV(),
      blocked: prodCell(
        142,
        "config.yaml mcp_servers — 142 disabled",
        "config.yaml"
      ),
      notVerified: prodCell(
        383,
        "محسوبة: مفيش تنفيذ موثق لسيرفر MCP فردي في الجرد",
        "—"
      ),
    },
    {
      key: "providers",
      labelAr: "المزودون",
      labelEn: "Providers",
      icon: "🔌",
      total: prodCell(
        13,
        "provider_models_cache.json — 13 مزود على هرمس الإنتاج (جرد V29-CORE)",
        "models cache"
      ),
      enabledExposed: liveCell(
        providerSet.size,
        "تشكيلة سيلينا MODEL_ROSTER — مزودين أحياء وقت النداء («Selena exposed»)",
        "Selena runtime"
      ),
      callable: NV(),
      executed: NV(),
      failed: NV(),
      blocked: NV(),
      notVerified: prodCell(
        13,
        "محسوبة: مفيش تتبع موثق لكل مزود في الجرد",
        "—"
      ),
    },
    {
      key: "models",
      labelAr: "الموديلات",
      labelEn: "Models",
      icon: "✨",
      total: prodCell(
        1407,
        "provider_models_cache.json — 1,407 موديل من 13 مزود (جرد V29-CORE)",
        "models cache"
      ),
      enabledExposed: liveCell(
        rosterLen,
        "تشكيلة سيلينا MODEL_ROSTER — عدّ حي وقت النداء («Selena exposed»)",
        "Selena runtime"
      ),
      callable: liveCell(
        allowedLen,
        `allowedModels(plan) — الموديلات المتاحة لباقة "${user.plan}" وقت النداء`,
        "Selena runtime"
      ),
      executed: NV(),
      failed: NV(),
      blocked: NV(),
      notVerified: prodCell(
        1407,
        "محسوبة: مفيش تتبع تشغيل موثق لكل موديل في الجرد",
        "—"
      ),
    },
    {
      key: "glm",
      labelAr: "موديلات GLM",
      labelEn: "GLM (zai)",
      icon: "🧠",
      total: prodCell(
        13,
        "provider_models_cache.json zai.models — 13 موديل GLM (zai مباشر بدون وسيط) (جرد V29-CORE)",
        "zai.models"
      ),
      enabledExposed: NV(),
      callable: NV(),
      executed: NV(),
      failed: NV(),
      blocked: NV(),
      notVerified: prodCell(
        13,
        "محسوبة: مفيش تتبع موثق لموديل GLM فردي في الجرد",
        "—"
      ),
    },
    {
      key: "rpc-gateway",
      labelAr: "RPC — بوابة هيرمس",
      labelEn: "RPC (Gateway)",
      icon: "🚪",
      total: prodCell(
        237,
        "tui_gateway/contracts/*.py — كتالوج العقود الرسمي (المطابقة الإلزامية عند import) (جرد V29-CORE)",
        "Hermes contracts"
      ),
      enabledExposed: docCell(
        223,
        "rpc-inventory.ts documentedPlatform — الميثودز الموثقة في دليل هرمس للإنتاج (selena-hermes-guide.pdf)",
        "دليل هرمس"
      ),
      callable: prodCell(
        39,
        "tui_gateway/selena_isolation.py:242 — _NORMAL_USER_METHODS (allowlist المستخدم العادي)",
        "selena_isolation.py",
        "الوكيل بيوصل الباقي عبر rpc_call (تمرير حقيقي)"
      ),
      executed: NV(),
      failed: NV(),
      blocked: NV(),
      notVerified: prodCell(
        237,
        "محسوبة: مفيش عدّاد تنفيذ موثق على مستوى البوابة في الجرد",
        "—"
      ),
    },
    {
      key: "rpc-selena",
      labelAr: "RPC — مكشوف سيلينا",
      labelEn: "RPC (Selena exposed)",
      icon: "⭐",
      total: liveCell(
        rpcCount,
        "سجل سيلينا الداخلي RPC_REGISTRY — عدّ حي وقت النداء",
        "Selena runtime"
      ),
      enabledExposed: liveCell(
        inv.uiBacked,
        "rpc-inventory.ts uiBacked — الميثودز اللي ليها زر/صفحة في واجهة سيلينا",
        "rpc-inventory"
      ),
      callable: liveCell(
        inv.agentCallable,
        "rpc-inventory.ts agentCallable — كلها ما عدا admin.hermes_update (أدمن بس)",
        "rpc-inventory"
      ),
      executed: liveCell(
        inv.sandboxTested,
        "rpc-inventory.ts sandboxTested — متحقق فعليًا في السندبوكس (V27/V28)",
        "rpc-inventory",
        "توثيق تنفيذ سندبوكس — مش عدّاد تشغيل إنتاجي"
      ),
      failed: NV(),
      blocked: NV(),
      notVerified: liveCell(
        rpcCount - inv.sandboxTested,
        "محسوبة حية: عدد سجل RPC − sandboxTested الموثقة في rpc-inventory.ts",
        "rpc-inventory"
      ),
      noteAr: `التفصيل الحي: ${inv.implementedRealLocal} REAL_LOCAL · ${inv.implementedRealProd} REAL_PROD · ${inv.wrappers} WRAPPER`,
    },
    {
      key: "plugins",
      labelAr: "الإضافات",
      labelEn: "Plugins",
      icon: "🧩",
      total: prodCell(
        20,
        "/usr/local/lib/hermes-agent/plugins/ — 18 built-in + 2 إضافات مستخدمين (جرد V29-CORE)",
        "plugins/",
        "18 built-in + 2 مستخدم"
      ),
      enabledExposed: NV(),
      callable: NV(),
      executed: NV(),
      failed: NV(),
      blocked: NV(),
      notVerified: prodCell(
        20,
        "محسوبة: مفيش تنفيذ موثق لإضافة فردية في الجرد",
        "—"
      ),
    },
    {
      key: "commands",
      labelAr: "الأوامر",
      labelEn: "Commands",
      icon: "⌨️",
      total: docCell(
        3,
        "rpc-registry.ts command.dispatch — أوامر السلاش المطبّقة فعليًا في الـhandler (/image /search /read)",
        "rpc-registry"
      ),
      enabledExposed: docCell(
        3,
        "نفس المصدر — الأوامر الثلاثة مسجّلة وشغالة في السجل",
        "rpc-registry"
      ),
      callable: docCell(
        3,
        "نفس المصدر — أي مستخدم/وكيل ينادي command.dispatch بيها",
        "rpc-registry"
      ),
      executed: NV(),
      failed: NV(),
      blocked: NV(),
      notVerified: docCell(
        3,
        "محسوبة: مفيش عدّاد تنفيذ موثق للأوامر في الجرد",
        "—"
      ),
    },
    {
      key: "allowlist",
      labelAr: "قائمة السماح",
      labelEn: "Allowlist",
      icon: "🛡",
      total: prodCell(
        39,
        "tui_gateway/selena_isolation.py:242 — _NORMAL_USER_METHODS (جرد V29-CORE)",
        "selena_isolation.py"
      ),
      enabledExposed: prodCell(
        39,
        "نفس المصدر — كل طرق القائمة مسموحة للمستخدم العادي",
        "selena_isolation.py"
      ),
      callable: prodCell(
        39,
        "تعريف القائمة: الطرق اللي المستخدم العادي يقدر يناديها على البوابة",
        "selena_isolation.py"
      ),
      executed: NV(),
      failed: NV(),
      blocked: NV(),
      notVerified: prodCell(
        39,
        "محسوبة: مفيش عدّاد تنفيذ موثق لطرق القائمة في الجرد",
        "—"
      ),
    },
  ];

  // ── سلسلة الـRPC: من عقود هيرمس لحد التنفيذ المتحقق ──
  const rpcChain: NumberedItem[] = [
    {
      key: "hermes",
      labelAr: "عقود بوابة هيرمس",
      value: 237,
      source: "tui_gateway/contracts/*.py — كتالوج العقود الرسمي",
      sourceShort: "Hermes contracts",
      live: false,
      verifiedAt: PROD_AUDIT_DATE,
    },
    {
      key: "allowlist",
      labelAr: "allowlist المستخدم العادي",
      value: 39,
      source: "tui_gateway/selena_isolation.py:242 — _NORMAL_USER_METHODS",
      sourceShort: "selena_isolation.py",
      live: false,
      verifiedAt: PROD_AUDIT_DATE,
    },
    {
      key: "wrappers",
      labelAr: "أغلفة سيلينا (wrappers)",
      value: rpcCount,
      source: "سجل سيلينا RPC_REGISTRY — عدّ حي وقت النداء",
      sourceShort: "Selena runtime",
      live: true,
      verifiedAt: generatedAt,
    },
    {
      key: "ui-backed",
      labelAr: "لها واجهة (UI-backed)",
      value: inv.uiBacked,
      source: "rpc-inventory.ts uiBacked — زر/صفحة في واجهة سيلينا",
      sourceShort: "rpc-inventory",
      live: true,
      verifiedAt: generatedAt,
    },
    {
      key: "agent-callable",
      labelAr: "قابلة للاستدعاء من الوكيل",
      value: inv.agentCallable,
      source: "rpc-inventory.ts agentCallable — من أدوات الوكيل (rpc_call)",
      sourceShort: "rpc-inventory",
      live: true,
      verifiedAt: generatedAt,
    },
    {
      key: "sandbox-tested",
      labelAr: "متحققة في السندبوكس",
      value: inv.sandboxTested,
      source: "rpc-inventory.ts sandboxTested — تنفيذ فعلي متوثق (V27/V28)",
      sourceShort: "rpc-inventory",
      live: true,
      verifiedAt: generatedAt,
    },
  ];

  // ── أرقام الـmanifest الحية في البيئة الحالية ──
  const runtimeLive: NumberedItem[] = [
    { key: "rpc-internal", labelAr: "ميثودز RPC بسجل سيلينا", value: rpcCount, source: "RPC_REGISTRY — عدّ حي وقت النداء", sourceShort: "Selena runtime", live: true, verifiedAt: generatedAt },
    { key: "rpc-ui", labelAr: "منها ليها واجهة (UI-backed)", value: inv.uiBacked, source: "rpc-inventory.ts uiBacked", sourceShort: "rpc-inventory", live: true, verifiedAt: generatedAt },
    { key: "rpc-agent", labelAr: "منها قابلة للاستدعاء من الوكيل", value: inv.agentCallable, source: "rpc-inventory.ts agentCallable", sourceShort: "rpc-inventory", live: true, verifiedAt: generatedAt },
    { key: "rpc-tested", labelAr: "منها متحققة في السندبوكس", value: inv.sandboxTested, source: "rpc-inventory.ts sandboxTested (V27/V28)", sourceShort: "rpc-inventory", live: true, verifiedAt: generatedAt },
    { key: "agent-tools", labelAr: "أدوات وكيل سيلينا", value: toolsTotal, source: "TOOL_LABELS — عدّ حي وقت النداء («Selena exposed»)", sourceShort: "Selena runtime", live: true, verifiedAt: generatedAt },
    { key: "tools-work-only", labelAr: "أدوات وضع الشغل بس", value: toolsWorkOnly, source: "WORK_ONLY_TOOLS ∩ TOOL_LABELS (terminal_run, browser_action)", sourceShort: "Selena runtime", live: true, verifiedAt: generatedAt },
    { key: "providers", labelAr: "مزودين تشكيلة سيلينا", value: providerSet.size, source: "MODEL_ROSTER providers — عدّ حي («Selena exposed»)", sourceShort: "Selena runtime", live: true, verifiedAt: generatedAt },
    { key: "models", labelAr: "موديلات تشكيلة سيلينا", value: rosterLen, source: "MODEL_ROSTER — عدّ حي («Selena exposed»)", sourceShort: "Selena runtime", live: true, verifiedAt: generatedAt },
    { key: "models-allowed", labelAr: "موديلات متاحة لباقة الأدمن", value: allowedLen, source: `allowedModels("${user.plan}") — عدّ حي`, sourceShort: "Selena runtime", live: true, verifiedAt: generatedAt },
    { key: "pages", labelAr: "صفحات المنصة المسجلة", value: pagesCount, source: "PLATFORM_PAGES — عدّ حي", sourceShort: "Selena runtime", live: true, verifiedAt: generatedAt },
    { key: "engines", labelAr: "محركات المهام", value: enginesCount, source: "TASK_ENGINES — عدّ حي", sourceShort: "Selena runtime", live: true, verifiedAt: generatedAt },
    { key: "user-taught", labelAr: "مهارات المستخدمين المعلّمة", value: userTaught, source: "DB Setting skills.user_taught — عدّ حي من قاعدة البيانات", sourceShort: "قاعدة بيانات سيلينا", live: true, verifiedAt: generatedAt },
    {
      key: "skills-active",
      labelAr: "مهارات كتالوج سيلينا المفعّلة",
      value: catalog.skills.active,
      source: catalog.skills.source,
      sourceShort: "كتالوج سيلينا",
      live: catalog.skills.live,
      verifiedAt: catalog.skills.live ? generatedAt : null,
      noteAr: "«Selena exposed»",
    },
    {
      key: "skills-total",
      labelAr: "مهارات كتالوج سيلينا (إجمالي)",
      value: catalog.skills.total,
      source: catalog.skills.source,
      sourceShort: "كتالوج سيلينا",
      live: catalog.skills.live,
      verifiedAt: catalog.skills.live ? generatedAt : null,
      noteAr: "«Selena exposed»",
    },
    {
      key: "mcp-active",
      labelAr: "سيرفرات MCP بكتالوج سيلينا (مفعّل)",
      value: catalog.mcp.active,
      source: catalog.mcp.source,
      sourceShort: "كتالوج سيلينا",
      live: catalog.mcp.live,
      verifiedAt: catalog.mcp.live ? generatedAt : null,
      noteAr: "«Selena exposed»",
    },
    {
      key: "mcp-total",
      labelAr: "سيرفرات MCP بكتالوج سيلينا (مهيأ)",
      value: catalog.mcp.total,
      source: catalog.mcp.source,
      sourceShort: "كتالوج سيلينا",
      live: catalog.mcp.live,
      verifiedAt: catalog.mcp.live ? generatedAt : null,
      noteAr: "«Selena exposed»",
    },
  ];

  // ── مصدر الحقيقة على الإنتاج (جرد V29-CORE الموثق) ──
  const productionAudit = {
    titleAr: "مصدر الحقيقة على الإنتاج (جرد 2026-09-27)",
    verifiedAt: PROD_AUDIT_DATE,
    live: false,
    noteAr:
      "الأرقام دي متوثقة من قراءة مباشرة لملفات هرمس على الإنتاج (V29-CORE) — مش بتتقرا وقت النداء، فمش «live» بالصدق كده.",
    items: [
      { key: "rpc-contracts", labelAr: "ميثودز بوابة هيرمس (RPC contracts)", value: 237, source: "tui_gateway/contracts/*.py — كتالوج العقود الرسمي (المطابقة الإلزامية عند import)", sourceShort: "Hermes contracts" },
      { key: "allowlist", labelAr: "Allowlist المستخدم العادي", value: 39, source: "tui_gateway/selena_isolation.py:242 (_NORMAL_USER_METHODS)", sourceShort: "selena_isolation.py" },
      { key: "skills-disk", labelAr: "Skills على القرص (SKILL.md)", value: 8556, source: "find /home/selena/.hermes/skills", sourceShort: "قرص هرمس" },
      { key: "skills-disabled", labelAr: "Skills معطّلة (config)", value: 5, source: "config.yaml skills.disabled (apple-notes, apple-reminders, chronos, findmy, imessage)", sourceShort: "config.yaml" },
      { key: "skills-optional", labelAr: "Optional skills", value: 24, source: "/usr/local/lib/hermes-agent/optional-skills", sourceShort: "optional-skills/" },
      { key: "mcp-total", labelAr: "MCP servers (إجمالي)", value: 383, source: "config.yaml mcp_servers", sourceShort: "config.yaml" },
      { key: "mcp-enabled", labelAr: "MCP مفعّلة", value: 241, source: "config.yaml mcp_servers (enabled)", sourceShort: "config.yaml" },
      { key: "mcp-disabled", labelAr: "MCP معطّلة", value: 142, source: "config.yaml mcp_servers (disabled)", sourceShort: "config.yaml" },
      { key: "models-cache", labelAr: "الموديلات (cache)", value: 1407, source: "provider_models_cache.json — 1,407 موديل", sourceShort: "models cache" },
      { key: "providers", labelAr: "المزودون", value: 13, source: "provider_models_cache.json — 13 مزود", sourceShort: "models cache" },
      { key: "glm", labelAr: "موديلات GLM (zai مباشر)", value: 13, source: "provider_models_cache.json zai.models", sourceShort: "zai.models" },
      { key: "tools", labelAr: "أدوات فريدة", value: 95, source: "toolsets.py TOOLSETS — 95 أداة عبر 61 toolset", sourceShort: "toolsets.py" },
      { key: "toolsets", labelAr: "أطقم الأدوات (toolsets)", value: 61, source: "toolsets.py TOOLSETS", sourceShort: "toolsets.py" },
      { key: "plugins", labelAr: "الإضافات", value: 20, source: "/usr/local/lib/hermes-agent/plugins/ — 18 built-in + 2 مستخدم", sourceShort: "plugins/" },
    ] as { key: string; labelAr: string; value: number; source: string; sourceShort: string }[],
  };

  return NextResponse.json(
    {
      ok: true,
      environment: isProd ? "production" : "sandbox",
      generatedAt,
      auditDate: PROD_AUDIT_DATE,
      counts: {
        rows: rows.length,
        liveItems: runtimeLive.length,
        prodItems: productionAudit.items.length,
        notVerifiedCells: rows.reduce(
          (a, r) =>
            a +
            [r.total, r.enabledExposed, r.callable, r.executed, r.failed, r.blocked, r.notVerified].filter(
              (c) => c.value === null
            ).length,
          0
        ),
      },
      rows,
      rpcChain,
      rpcInventory: inv,
      runtimeLive,
      productionAudit,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
