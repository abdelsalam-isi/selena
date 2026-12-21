// ═══════════════════════════════════════════════════════════════════
// MCP — البوابات 🌐 (V26-9): أي مستخدم مسجّل يقدر يضيف سيرفر MCP.
// الداتا من المسار المحلي /selena/api/mcp (fetch مباشر — بدون client.ts):
// الإنتاج: دليل داشبورد المنصة الحقيقي + إضافة/حذف عبر البوابة؛
// المعاينة: سيرفرات ديمو + إضافات المستخدم المحفوظة (Setting).
//
// FIX-B3 (نقطة ٢٥ — ممنوع الأرقام الثابتة): الأعداد من رد الـAPI
// بس — مفيش fallback رقمي. preview:true → شارة «بيانات معاينة»؛
// فشل/fallback الداشبورد → «غير متاح»؛ مع طابع آخر تحديث (fetchedAt).
//
// V36-2 (P1 closure — أسطول MCP الحقيقي، HERMES-FIRST): قسم جديد
// «أسطول خوادم MCP الحقيقي» بيتوصّل بمسارات هرمس الحقيقية عبر
// platform.call (REUSE_HERMES — مفيش باك-إند جديد في سيلينا):
//   GET    /api/mcp/servers                    (كل الموثقين — القراءة)
//   POST   /api/mcp/servers/{name}/test        (أدمن — probe حقيقي)
//   POST   /api/mcp/servers/{name}/auth        (أدمن — بدء فلو OAuth)
//   GET    /api/mcp/oauth/flows/{flow_id}      (مالك الفلو — متابعة)
//   DELETE /api/mcp/oauth/flows/{flow_id}      (إلغاء الفلو)
//   PUT    /api/mcp/servers/{name}/enabled     (أدمن — تفعيل/إيقاف)
//   DELETE /api/mcp/servers/{name}             (أدمن — حذف)
//   GET    /api/mcp/catalog                    (كل الموثقين — الكتالوج)
//   POST   /api/mcp/catalog/install            (أدمن — تثبيت خلفي)
// كل الأفعال الإدارية بتظهر للأدمن بس (الدور من متجر سيلينا) — وغير
// الأدمن بياخد 403 من الباك-إند نفسه لو حاول. القسم القديم (بوابات
// toolsets + سيرفرات المستخدم) زي ما هو — حقيقي وموثّق.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Activity, KeyRound, Loader2, Plus, Power, Search, Trash2, X } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import { prefillComposer } from "../chat/composer";
import { selenaApi } from "@/lib/selena/client";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard,
  PreviewNote, PageSkeleton, ErrorBanner, EmptyState,
  usePlatformData, usePlatformAction,
} from "./page-kit";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  getMcpTested, MCP_TESTED_SUMMARY, MCP_VERDICT_LABEL, MCP_TESTED_AT,
  type McpTestedEntry, type McpTestedVerdict,
} from "@/lib/selena/mcp-tested";

// ─── الأشكال (مرآة مسار /selena/api/mcp) ──────────────────────────
type Transport = "http" | "sse" | "stdio";
type ServerStatus = "connected" | "parked" | "error";

interface McpServer {
  id?: string;
  name: string;
  label?: string;
  transport: Transport;
  toolsCount: number;
  status: ServerStatus;
  desc?: string;
  mine?: boolean;
}

interface McpStats { total: number | null; active: number | null; userAdded: number | null }
interface McpPayload {
  preview?: boolean;
  fallback?: boolean;
  servers?: McpServer[];
  stats?: McpStats;
}

// ─── شكل أسطول هرمس الحقيقي (GET /api/mcp/servers) ─────────────────
// snake_case زي هرمس بالظبط (tools_count/enabled…) مع تحمّل camelCase.
type FleetTransport = "stdio" | "http" | "sse" | "other";

interface FleetServer {
  name: string;
  transport: FleetTransport;
  transportRaw: string;
  enabled: boolean | null;
  toolsCount: number | null;
  status: string | null;
  endpoint: string | null; // url للأ remotе — command (+args) لـ stdio
  envRequired: string[];
}

interface HermesFleetPayload { servers?: unknown }

interface CatalogEntry {
  name: string;
  description: string | null;
  envRequired: string[];
}

interface HermesCatalogPayload { entries?: unknown }

/** نتيجة فحص حقيقي (POST /api/mcp/servers/{name}/test) */
interface FleetTestResult {
  ok: boolean;
  toolsCount: number | null;
  toolNames: string[];
  latencyMs: number | null;
  error: string | null;
}

/** حالة فلو OAuth الجاري (start → poll → approved/error/timeout) */
type OauthPhase = "starting" | "pending" | "approved" | "timeout" | "error";
interface OauthFlowState {
  server: string;
  phase: OauthPhase;
  flowId: string | null;
  authUrl: string | null;
  detail: string | null;
}

const arNum = (n: number): string => n.toLocaleString("ar-EG");

/** تنسيق طابع زمني لآخر تحديث ناجح */
const arTime = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
};

const SERVER_ICON: Record<string, string> = {
  github: "🐙", playwright: "🎭", airtable: "🗂", exa: "🔎", "chrome-devtools": "🧰",
  context7: "📚", "youtube-transcript": "🎬", wikipedia: "📕", arxiv: "📄", firecrawl: "🔥",
};

const TRANSPORT_AR: Record<Transport, string> = { stdio: "stdio", http: "HTTP", sse: "SSE" };

// ─── تطبيع أسطول هرمس (متسامح: snake_case أو camelCase) ────────────
function normalizeFleet(payload: unknown): FleetServer[] {
  const box = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const raw = Array.isArray(box.servers)
    ? box.servers
    : Array.isArray(payload)
      ? payload
      : Array.isArray(box.items)
        ? box.items
        : [];
  const out: FleetServer[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name.trim() : "";
    if (!name) continue;
    const transportRaw = typeof r.transport === "string" ? r.transport.trim().toLowerCase() : "";
    const transport: FleetTransport =
      transportRaw === "stdio"
        ? "stdio"
        : transportRaw === "http" ||
            transportRaw === "streamable_http" ||
            transportRaw === "streamable-http" ||
            transportRaw === "http_streamable"
          ? "http"
          : transportRaw === "sse"
            ? "sse"
            : "other";
    const enabled =
      r.enabled === undefined && r.is_enabled === undefined && r.isEnabled === undefined
        ? null
        : Boolean(r.enabled ?? r.is_enabled ?? r.isEnabled);
    const toolsRaw =
      r.tools_count !== undefined ? r.tools_count : r.toolsCount !== undefined ? r.toolsCount : r.tools;
    const toolsCount =
      typeof toolsRaw === "number" && Number.isFinite(toolsRaw)
        ? toolsRaw
        : Array.isArray(toolsRaw)
          ? toolsRaw.length
          : null;
    const status = typeof r.status === "string" && r.status.trim() ? r.status.trim() : null;
    let endpoint: string | null = null;
    if (typeof r.url === "string" && r.url.trim()) {
      endpoint = r.url.trim();
    } else if (typeof r.command === "string" && r.command.trim()) {
      const args = Array.isArray(r.args) ? r.args.filter((a) => typeof a === "string").join(" ") : "";
      endpoint = args ? `${r.command.trim()} ${args}` : r.command.trim();
    }
    const envRequired = Array.isArray(r.env_required)
      ? r.env_required.filter((v): v is string => typeof v === "string")
      : Array.isArray(r.envRequired)
        ? r.envRequired.filter((v): v is string => typeof v === "string")
        : [];
    out.push({ name, transport, transportRaw, enabled, toolsCount, status, endpoint, envRequired });
  }
  return out;
}

// ─── تطبيع كتالوج هرمس (GET /api/mcp/catalog) ──────────────────────
function normalizeCatalog(payload: unknown): CatalogEntry[] {
  const box = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const raw = Array.isArray(box.entries)
    ? box.entries
    : Array.isArray(payload)
      ? payload
      : Array.isArray(box.items)
        ? box.items
        : [];
  const envNames = (v: unknown): string[] => {
    if (!Array.isArray(v)) return [];
    const names: string[] = [];
    for (const e of v) {
      if (typeof e === "string") {
        names.push(e);
      } else if (e && typeof e === "object") {
        const n = (e as Record<string, unknown>).name;
        if (typeof n === "string") names.push(n);
      }
    }
    return names;
  };
  const out: CatalogEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name.trim() : "";
    if (!name) continue;
    out.push({
      name,
      description: typeof r.description === "string" && r.description.trim() ? r.description.trim() : null,
      envRequired: envNames(r.env_required !== undefined ? r.env_required : r.envRequired),
    });
  }
  return out;
}

// ─── تطبيع نتيجة الفحص (POST /api/mcp/servers/{name}/test) ─────────
function normalizeTestResult(data: unknown): FleetTestResult {
  const d = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const okRaw = d.ok ?? d.success;
  const ok = okRaw === true || okRaw === "true";
  let toolsCount: number | null = null;
  const toolNames: string[] = [];
  if (Array.isArray(d.tools)) {
    toolsCount = d.tools.length;
    for (const t of d.tools.slice(0, 8)) {
      if (typeof t === "string") {
        toolNames.push(t);
      } else if (t && typeof t === "object" && typeof (t as Record<string, unknown>).name === "string") {
        toolNames.push((t as Record<string, unknown>).name as string);
      }
    }
  } else {
    const n = Number(d.tools_count ?? d.toolsCount ?? d.tools);
    if (Number.isFinite(n)) toolsCount = n;
  }
  const latencyRaw = d.latency ?? d.latency_ms ?? d.latencyMs;
  const latencyMs = Number.isFinite(Number(latencyRaw)) ? Number(latencyRaw) : null;
  const errObj = d.error && typeof d.error === "object" ? (d.error as Record<string, unknown>) : null;
  const error =
    typeof d.error === "string"
      ? d.error
      : typeof errObj?.message === "string"
        ? (errObj.message as string)
        : typeof d.detail === "string"
          ? d.detail
          : null;
  return { ok, toolsCount, toolNames, latencyMs, error };
}

/** استخراج نص الخطأ الحقيقي من جسم رد هرمس (error/detail/message) */
function hermesErrorText(data: unknown, fallback: string): string {
  if (data && typeof data === "object") {
    const d = data as Record<string, unknown>;
    for (const key of ["error", "detail", "message"]) {
      const v = d[key];
      if (typeof v === "string" && v.trim()) return v.trim();
      if (v && typeof v === "object") {
        const m = (v as Record<string, unknown>).message;
        if (typeof m === "string" && m.trim()) return m.trim();
      }
    }
  }
  return fallback;
}

// ─── شارة حالة السيرفر ────────────────────────────────────────────
function ServerStatusBadge({ status }: { status: ServerStatus }) {
  const meta =
    status === "connected"
      ? { cls: "bg-emerald-400/15 text-emerald-300", label: "متصل", dot: "bg-emerald-300" }
      : status === "error"
        ? { cls: "bg-red-400/15 text-red-300", label: "خطأ اتصال", dot: "bg-red-300" }
        : { cls: "bg-amber-400/15 text-amber-300", label: "متوقف (parked)", dot: "bg-amber-300" };
  return (
    <span className={cn("flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold", meta.cls)}>
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
      {meta.label}
    </span>
  );
}

function TransportChip({ transport }: { transport: Transport }) {
  return (
    <span
      dir="ltr"
      title={`نقل MCP: ${TRANSPORT_AR[transport]}`}
      className="shrink-0 rounded-full bg-violet-400/15 px-2 py-0.5 font-mono text-[10px] font-bold text-violet-300"
    >
      {TRANSPORT_AR[transport]}
    </span>
  );
}

// ─── شرائح أسطول هرمس ──────────────────────────────────────────────
function FleetTransportChip({ transport, raw }: { transport: FleetTransport; raw: string }) {
  const label = transport === "other" ? (raw || "—") : TRANSPORT_AR[transport];
  return (
    <span
      dir="ltr"
      title={`نقل MCP: ${label}`}
      className="shrink-0 rounded-full bg-violet-400/15 px-2 py-0.5 font-mono text-[10px] font-bold text-violet-300"
    >
      {label}
    </span>
  );
}

function FleetEnabledBadge({ enabled }: { enabled: boolean | null }) {
  if (enabled === null) {
    return (
      <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold text-sl-dim">
        الحالة غير معروفة
      </span>
    );
  }
  return enabled ? (
    <span className="shrink-0 rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">مفعّل</span>
  ) : (
    <span className="shrink-0 rounded-full bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">معطّل</span>
  );
}

function FleetStatusChip({ status }: { status: string }) {
  const s = status.toLowerCase();
  const cls =
    s.includes("connect") || s.includes("ok") || s.includes("active") || s.includes("ready")
      ? "bg-emerald-400/15 text-emerald-300"
      : s.includes("error") || s.includes("fail") || s.includes("dead")
        ? "bg-red-400/15 text-red-300"
        : s.includes("park") || s.includes("disabl")
          ? "bg-amber-400/15 text-amber-300"
          : "bg-white/10 text-sl-dim";
  return (
    <span dir="ltr" title={`حالة الخادم في هرمس: ${status}`} className={cn("shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold", cls)}>
      {status}
    </span>
  );
}

function ServerCard({ s, onDelete }: { s: McpServer; onDelete?: (s: McpServer) => void }) {
  const icon = SERVER_ICON[s.name] ?? "🌐";
  return (
    <article className="flex flex-col gap-2.5 rounded-2xl border border-sl-line bg-sl-bg p-4">
      <header className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" className="shrink-0 text-2xl">{icon}</span>
          <div className="min-w-0">
            <h3 dir="ltr" className="truncate text-start text-sm font-extrabold text-sl-ink">{s.label ?? s.name}</h3>
            <p dir="ltr" className="truncate text-start font-mono text-[10px] text-sl-dim">{s.name}</p>
          </div>
        </div>
        <ServerStatusBadge status={s.status} />
      </header>
      {s.desc ? <p className="text-[11px] leading-5 text-sl-dim">{s.desc}</p> : null}
      <footer className="mt-auto flex flex-wrap items-center gap-2">
        <TransportChip transport={s.transport} />
        <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-ink">
          {s.toolsCount} أداة
        </span>
        {s.mine ? (
          <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
            بتاعتك
          </span>
        ) : null}
        {s.mine && onDelete ? (
          <button
            type="button"
            onClick={() => onDelete(s)}
            aria-label={`حذف سيرفر ${s.label ?? s.name} اللي انتضيفه`}
            title="حذف السيرفر بتاعك"
            className="ms-auto flex h-11 w-11 items-center justify-center rounded-full border border-red-400/30 text-red-300 transition-colors hover:bg-red-400/10 focus-visible:outline-2 focus-visible:outline-red-400"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </footer>
    </article>
  );
}

// ─── شارة ودليل التدقيق الحي (لقطة MCP_TESTED_AT — لا أرقام حية) ──────
// مصدر البيانات: استدعاءات حية على داشبورد اختبار معزول (تقرير mcp-data).
// لا زر «تشغيل» مباشر هنا عمدًا: مسار /selena/api/mcp بلا مسار تنفيذ أدوات،
// والتشغيل الحي الحقيقي يتم عبر الشات (زر «استخدم في الشات»).
const MCP_TESTED_BADGE_CLS: Record<McpTestedVerdict, string> = {
  working: "bg-emerald-400/10 text-emerald-200",
  preview: "bg-violet-400/10 text-violet-200",
  gated: "bg-amber-400/10 text-amber-300",
  broken: "bg-red-400/10 text-red-200",
  "not-testable": "bg-white/10 text-sl-dim",
  "not-tested": "bg-white/10 text-sl-dim",
};

function McpTestedBadge({ verdict }: { verdict: McpTestedVerdict }) {
  return (
    <span
      title={`نتيجة التدقيق الحي (${MCP_TESTED_AT}): ${MCP_VERDICT_LABEL[verdict]}`}
      className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold", MCP_TESTED_BADGE_CLS[verdict])}
    >
      تدقيق: {MCP_VERDICT_LABEL[verdict]}
    </span>
  );
}

function McpTestedEvidence({ entry }: { entry: McpTestedEntry }) {
  return (
    <div className="rounded-2xl border border-sl-line/60 bg-white/[0.02] p-3 text-xs leading-5">
      <p className="font-bold text-sl-ink">
        {entry.fn}
        {entry.scope === "plugin" ? (
          <span className="ms-2 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-sl-dim">
            من إضافة — خارج عدّ MCP
          </span>
        ) : null}
      </p>
      {entry.testedTool ? (
        <p dir="ltr" title={entry.testedInput ?? ""} className="mt-1 truncate text-start font-mono text-[11px] text-sl-dim">
          {entry.testedTool}
          {entry.testedInput ? `  ${entry.testedInput}` : ""}
        </p>
      ) : null}
      <p className="mt-1 text-sl-dim">{entry.evidence}</p>
      {entry.need ? (
        <p className="mt-1 font-bold text-amber-300">يحتاج: {entry.need}</p>
      ) : null}
      {entry.scopeNote ? (
        <p className="mt-1 text-sl-dim">نطاق الإثبات: {entry.scopeNote}</p>
      ) : null}
      <p className="mt-1 text-[10px] text-sl-dim">
        تدقيق حي {MCP_TESTED_AT} — الأداة المختبرة فقط؛ الأرقام الحية من الداشبورد أعلاه.
      </p>
    </div>
  );
}

// ─── صف خادم من أسطول هرمس (أزرار الأدمن بتظهر للأدمن بس) ──────────
function FleetServerRow({
  srv, isAdmin, busy, confirmingDelete,
  onTest, onToggle, onRequestDelete, onCancelDelete, onConfirmDelete, onOauth, onUseInChat,
}: {
  srv: FleetServer;
  isAdmin: boolean;
  busy: boolean;
  confirmingDelete: boolean;
  onTest: () => void;
  onToggle: () => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  onOauth: () => void;
  onUseInChat: () => void;
}) {
  // زر OAuth: للخوادم البعيدة (http/sse) أو اللي بتعتمد على متغيرات بيئة
  const oauthable = srv.transport === "http" || srv.transport === "sse" || srv.envRequired.length > 0;
  const on = srv.enabled === true;
  const tested = getMcpTested(srv.name);
  return (
    <li className={cn("flex flex-col gap-2 rounded-2xl border border-sl-line bg-sl-bg p-3", on ? null : "opacity-80")}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p dir="ltr" title={srv.name} className="truncate text-start font-mono text-xs font-extrabold text-sl-ink">
            {srv.name}
          </p>
          {isAdmin && srv.endpoint ? (
            <p dir="ltr" title={srv.endpoint} className="mt-0.5 truncate text-start font-mono text-[10px] text-sl-dim">
              {srv.endpoint}
            </p>
          ) : isAdmin ? (
            <p className="mt-0.5 text-[10px] text-sl-dim">مفيش command/url في الرد</p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          <FleetTransportChip transport={srv.transport} raw={srv.transportRaw} />
          <FleetEnabledBadge enabled={srv.enabled} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {srv.status ? <FleetStatusChip status={srv.status} /> : null}
        {tested ? <McpTestedBadge verdict={tested.verdict} /> : null}
        <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-ink tabular-nums">
          {srv.toolsCount != null ? `${arNum(srv.toolsCount)} أداة` : "الأدوات غير معروفة"}
        </span>
        {isAdmin ? srv.envRequired.slice(0, 3).map((k) => (
          <span
            key={k}
            dir="ltr"
            title={`متغير بيئة مطلوب: ${k}`}
            className="rounded-full bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300"
          >
            {k}
          </span>
        )) : null}
        {isAdmin && srv.envRequired.length > 3 ? (
          <span className="text-[10px] font-bold text-sl-dim tabular-nums">+{arNum(srv.envRequired.length - 3)}</span>
        ) : null}
      </div>

      {tested ? <McpTestedEvidence entry={tested} /> : null}

      <div className="flex flex-wrap items-center gap-1.5 border-t border-sl-line/60 pt-2">
        {srv.enabled === true ? (
          <button
            type="button"
            onClick={onUseInChat}
            aria-label={`استخدم الخادم ${srv.name} في الشات`}
            title="يفتح الشات (وضع الشغل) برسالة جاهزة تطلب استخدام الخادم ده — التنفيذ نفسه بيحصل جوه دور هرمس، مش نداء MCP مباشر من سيلينا"
            className="flex h-11 items-center gap-1.5 rounded-xl border border-violet-400/30 px-3 text-xs font-bold text-violet-200 transition-colors hover:bg-violet-400/10"
          >
            💬 استخدم في الشات
          </button>
        ) : (
          <span className="text-[10px] font-bold text-sl-dim">غير مفعّل — «استخدم في الشات» متاحة للمفعّلة بس</span>
        )}
      </div>

      {isAdmin ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-sl-line/60 pt-2">
          <button
            type="button"
            onClick={onTest}
            disabled={busy}
            aria-label={`فحص الخادم ${srv.name} فعليًا (tools/list)`}
            title="فحص حقيقي: هرمس بيعمل probe لـ tools/list على الخادم ده"
            className="flex h-11 items-center gap-1.5 rounded-xl border border-sl-line px-3 text-xs font-bold text-sl-ink transition-colors hover:bg-white/5 disabled:opacity-50"
          >
            <Activity className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
            اختبار
          </button>
          {oauthable ? (
            <button
              type="button"
              onClick={onOauth}
              disabled={busy}
              aria-label={`بدء ربط OAuth للخادم ${srv.name}`}
              title="بدء فلو OAuth — هنفتح صفحة التفويض في نافذة جديدة ونتابع الحالة"
              className="flex h-11 items-center gap-1.5 rounded-xl border border-violet-400/30 px-3 text-xs font-bold text-violet-200 transition-colors hover:bg-violet-400/10 disabled:opacity-50"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              ربط OAuth
            </button>
          ) : null}
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={on ? `إيقاف الخادم ${srv.name}` : `تفعيل الخادم ${srv.name}`}
            title={on ? "إيقاف الخادم في هرمس (PUT enabled:false)" : "تفعيل الخادم في هرمس (PUT enabled:true)"}
            disabled={busy}
            onClick={onToggle}
            className={cn(
              "flex h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors disabled:opacity-50",
              on
                ? "border-amber-400/30 text-amber-200 hover:bg-amber-400/10"
                : "border-emerald-400/30 text-emerald-200 hover:bg-emerald-400/10"
            )}
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            {on ? "إيقاف" : "تفعيل"}
          </button>
          <span className="ms-auto flex items-center gap-1.5">
            {confirmingDelete ? (
              <>
                <button
                  type="button"
                  onClick={onConfirmDelete}
                  disabled={busy}
                  aria-label={`تأكيد حذف الخادم ${srv.name} نهائيًا`}
                  className="flex h-11 items-center gap-1.5 rounded-xl border border-red-400/40 bg-red-400/10 px-3 text-xs font-bold text-red-200 transition-colors hover:bg-red-400/20 disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                  تأكيد الحذف
                </button>
                <button
                  type="button"
                  onClick={onCancelDelete}
                  aria-label="إلغاء حذف الخادم"
                  className="h-11 rounded-xl border border-sl-line px-3 text-xs font-bold text-sl-dim transition-colors hover:bg-white/5"
                >
                  إلغاء
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onRequestDelete}
                disabled={busy}
                aria-label={`حذف الخادم ${srv.name} من أسطول هرمس`}
                title="حذف الخادم من هرمس نهائيًا"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-red-400/30 text-red-300 transition-colors hover:bg-red-400/10 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </span>
        </div>
      ) : null}
    </li>
  );
}

// ─── نموذج الإضافة ────────────────────────────────────────────────
interface AddForm { name: string; transport: Transport; url: string; command: string; args: string; desc: string }
const EMPTY_FORM: AddForm = { name: "", transport: "http", url: "", command: "", args: "", desc: "" };

const TRANSPORT_HINT: Record<Transport, string> = {
  http: "سيرفر بعيد بـ URL (Streamable HTTP)",
  sse: "سيرفر بعيد بأحداث SSE",
  stdio: "برنامج محلي بيتشغّل بأمر",
};

function AddServerDialog({
  open, onOpenChange, onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [form, setForm] = useState<AddForm>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const isRemote = form.transport === "http" || form.transport === "sse";

  useEffect(() => {
    if (open) {
      setForm(EMPTY_FORM);
      setFormError(null);
      setSubmitting(false);
    }
  }, [open]);

  const set = <K extends keyof AddForm>(key: K, value: AddForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const submit = async () => {
    if (submitting) return;
    setFormError(null);
    const name = form.name.trim();
    if (name.length < 2 || name.length > 80) {
      setFormError("اسم السيرفر لازم من ٢ لـ٨٠ حرف");
      return;
    }
    if (isRemote) {
      try {
        const u = new URL(form.url.trim());
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
      } catch {
        setFormError("الـURL لازم صالح ويبدأ بـ http أو https");
        return;
      }
    } else if (!form.command.trim()) {
      setFormError("سيرفرات stdio لازم ليها أمر تشغيل (command)");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/selena/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          transport: form.transport,
          url: isRemote ? form.url.trim() : undefined,
          command: isRemote ? undefined : form.command.trim(),
          args: isRemote ? undefined : form.args.trim(),
          desc: form.desc.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        messageAr?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.ok) {
        setFormError(data.error?.message ?? "تعذر إضافة السيرفر — جرّب تاني");
        return;
      }
      toast({ title: "اتضاف سيرفر MCP ✓", description: data.messageAr ?? "السيرفر بقى في قائمتك" });
      onOpenChange(false);
      onDone();
    } catch {
      setFormError("مش قادر أوصل للسيرفر — بص على الاتصال وجرّب تاني");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="gap-3 rounded-2xl border-sl-line bg-sl-surface p-4 text-sl-ink sm:max-w-lg sm:p-5"
      >
        <DialogHeader className="text-start">
          <div className="flex items-start justify-between gap-2">
            <DialogTitle className="text-base font-extrabold text-sl-ink">
              ➕ أضف سيرفر MCP
            </DialogTitle>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="إغلاق نموذج إضافة السيرفر"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <DialogDescription className="text-xs leading-5 text-sl-dim">
            وصّل سيلينا بأدوات جديدة — أي مستخدم مسجّل يقدر يضيف، والسيرفر بيتعلّم بشارة «بتاعتك».
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {/* الاسم */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="mcp-name" className="text-xs font-bold text-sl-dim">اسم السيرفر</label>
            <Input
              id="mcp-name"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              placeholder="مثال: my-search-gateway"
              aria-label="اسم السيرفر"
              className="h-11 bg-sl-bg text-sm"
              maxLength={80}
            />
          </div>

          {/* النقل */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-bold text-sl-dim">نوع النقل</span>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="اختيار نوع النقل">
              {(["http", "sse", "stdio"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={form.transport === t}
                  onClick={() => set("transport", t)}
                  className={cn(
                    "h-11 rounded-xl border font-mono text-xs font-bold transition-colors",
                    form.transport === t
                      ? "border-violet-400/60 bg-violet-400/10 text-violet-200"
                      : "border-sl-line bg-sl-bg text-sl-dim hover:bg-white/5"
                  )}
                >
                  {TRANSPORT_AR[t]}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-sl-dim">{TRANSPORT_HINT[form.transport]}</p>
          </div>

          {/* URL أو Command + Args */}
          {isRemote ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="mcp-url" className="text-xs font-bold text-sl-dim">رابط السيرفر (URL)</label>
              <Input
                id="mcp-url"
                dir="ltr"
                value={form.url}
                onChange={(e) => set("url", e.target.value)}
                placeholder="https://mcp.example.com/sse"
                aria-label="رابط سيرفر MCP"
                className="h-11 bg-sl-bg text-start text-sm"
                inputMode="url"
              />
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="mcp-command" className="text-xs font-bold text-sl-dim">أمر التشغيل (Command)</label>
                <Input
                  id="mcp-command"
                  dir="ltr"
                  value={form.command}
                  onChange={(e) => set("command", e.target.value)}
                  placeholder="npx -y @example/mcp-server"
                  aria-label="أمر تشغيل سيرفر stdio"
                  className="h-11 bg-sl-bg text-start font-mono text-xs"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="mcp-args" className="text-xs font-bold text-sl-dim">
                  المُعطيات (Args) — اختياري
                </label>
                <Input
                  id="mcp-args"
                  dir="ltr"
                  value={form.args}
                  onChange={(e) => set("args", e.target.value)}
                  placeholder="--port 3000 --verbose"
                  aria-label="معطيات أمر التشغيل"
                  className="h-11 bg-sl-bg text-start font-mono text-xs"
                />
              </div>
            </>
          )}

          {/* الوصف */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="mcp-desc" className="text-xs font-bold text-sl-dim">
              الوصف — اختياري
            </label>
            <Input
              id="mcp-desc"
              value={form.desc}
              onChange={(e) => set("desc", e.target.value)}
              placeholder="شو بيوفرّه السيرفر ده لسيلينا؟"
              aria-label="وصف السيرفر (اختياري)"
              className="h-11 bg-sl-bg text-sm"
              maxLength={300}
            />
          </div>

          {formError ? (
            <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs font-semibold text-red-200">
              {formError}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="إلغاء إضافة السيرفر"
              className="h-11 rounded-xl border border-sl-line px-4 text-sm font-bold text-sl-dim transition-colors hover:bg-white/5"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={submitting}
              aria-label="إرسال السيرفر الجديد"
              className="flex h-11 items-center gap-1.5 rounded-xl px-4 text-sm font-extrabold text-white transition-opacity hover:opacity-90 disabled:opacity-50 sl-grad-bg"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {submitting ? "بيضيف…" : "أضف السيرفر"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function McpPage() {
  const [payload, setPayload] = useState<McpPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  // ── V36-2: أسطول هرمس الحقيقي + الكتالوج (REUSE_HERMES) ──
  const user = useSelena((s) => s.user);
  const isAdmin = user?.role === "admin" || user?.role === "superadmin";
  const closePage = useSelena((s) => s.closePage);
  const setChatMode = useSelena((s) => s.setChatMode);
  // V2-BUILD: «استخدم في الشات» = دور شغل مملوء مسبقًا، لا نداء MCP مباشر
  // من سيلينا أبدًا — التنفيذ يتم داخل دور هرمس (النمط المثبت في discover).
  const useInChat = useCallback((srv: FleetServer) => {
    closePage();
    void setChatMode("work");
    prefillComposer(`استخدم سيرفر MCP «${srv.name}» في المهمة دي: `);
  }, [closePage, setChatMode]);

  const fleet = usePlatformData<HermesFleetPayload>("dashboard", "/api/mcp/servers", "GET");
  const catalog = usePlatformData<HermesCatalogPayload>("dashboard", "/api/mcp/catalog", "GET");
  const fleetRefresh = fleet.refresh;
  const act = usePlatformAction(); // أفعال الأدمن: تفعيل/حذف/OAuth/تثبيت
  const testAct = usePlatformAction(); // فحص الخادم (نتيجته في dialog مستقل)

  const [fleetQ, setFleetQ] = useState("");
  const [fleetVisible, setFleetVisible] = useState(50);
  const [catalogQ, setCatalogQ] = useState("");
  const [catalogVisible, setCatalogVisible] = useState(30);
  const [fleetConfirmDelete, setFleetConfirmDelete] = useState<string | null>(null);
  const [testFor, setTestFor] = useState<FleetServer | null>(null);
  const [testResult, setTestResult] = useState<FleetTestResult | null>(null);
  const [oauth, setOauth] = useState<OauthFlowState | null>(null);
  const oauthStopRef = useRef<(() => void) | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/selena/api/mcp", { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`النداء رجع ${res.status}`);
      }
      setPayload((await res.json()) as McpPayload);
      setFetchedAt(new Date().toISOString());
      setError(null);
    } catch (err) {
      setError((err as Error).message ?? "فشل النداء");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // إعادة ضبط الترقيم عند تغيير البحث (أسطول + كتالوج)
  useEffect(() => {
    setFleetVisible(50);
  }, [fleetQ]);
  useEffect(() => {
    setCatalogVisible(30);
  }, [catalogQ]);
  // إيقاف أي بولينج OAuth جاري عند الخروج من الصفحة
  useEffect(() => () => { oauthStopRef.current?.(); }, []);

  // تحصين: مينفعش نثق بشكل الرد ١٠٠٪ — بنقبل السيرفرات اللي ليها اسم بس
  const servers = useMemo(() => {
    const raw = payload?.servers;
    const list = Array.isArray(raw)
      ? raw
      : [];
    return list.filter(
      (s): s is McpServer =>
        Boolean(s) && typeof s === "object" && typeof (s as McpServer).name === "string"
    );
  }, [payload]);

  // FIX-B3: الأعداد من رد الـAPI بس — مفيش أرقام fallback. فشل
  // النداء أو fallback الداشبورد → null → «غير متاح».
  const stats: McpStats = useMemo(() => {
    const s = payload?.stats;
    const num = (v: unknown): number | null =>
      typeof v === "number" && Number.isFinite(v) ? v : null;
    if (!payload || error || payload.fallback) {
      return { total: null, active: null, userAdded: null };
    }
    return {
      total: num(s?.total),
      active: num(s?.active),
      userAdded: num(s?.userAdded),
    };
  }, [payload, error]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return servers;
    return servers.filter(
      (s) =>
        s.name.toLowerCase().includes(needle) ||
        (s.label ?? "").toLowerCase().includes(needle) ||
        (s.desc ?? "").toLowerCase().includes(needle)
    );
  }, [servers, q]);

  // ── تطبيع أسطول هرمس + الكتالوج ──
  // V2-BUILD: غير الأدمن لا يصلهم endpoint/command/env_required أصلًا —
  // تُمسح من البيانات قبل العرض (القراءة نفسها مسموحة لكل الموثقين في
  // هرمس، لكن سيلينا لا تعرض ولا تحتفظ بهذه التفاصيل لغير الأدمن).
  const fleetServers = useMemo(() => {
    const list = normalizeFleet(fleet.data);
    return isAdmin ? list : list.map((sv) => ({ ...sv, endpoint: null, envRequired: [] as string[] }));
  }, [fleet.data, isAdmin]);
  const catalogEntries = useMemo(() => {
    const list = normalizeCatalog(catalog.data);
    return isAdmin ? list : list.map((e) => ({ ...e, envRequired: [] as string[] }));
  }, [catalog.data, isAdmin]);

  const fleetStats = useMemo(() => {
    const total = fleetServers.length;
    const enabled = fleetServers.filter((s) => s.enabled === true).length;
    const known = fleetServers.filter((s) => s.toolsCount != null);
    const tools = known.length ? known.reduce((acc, s) => acc + (s.toolsCount ?? 0), 0) : null;
    return { total, enabled, tools, knownCount: known.length };
  }, [fleetServers]);

  const fleetFiltered = useMemo(() => {
    const needle = fleetQ.trim().toLowerCase();
    if (!needle) return fleetServers;
    return fleetServers.filter(
      (s) =>
        s.name.toLowerCase().includes(needle) ||
        (s.endpoint ?? "").toLowerCase().includes(needle) ||
        (s.status ?? "").toLowerCase().includes(needle) ||
        (s.transportRaw ?? "").toLowerCase().includes(needle)
    );
  }, [fleetServers, fleetQ]);

  const catalogFiltered = useMemo(() => {
    const needle = catalogQ.trim().toLowerCase();
    if (!needle) return catalogEntries;
    return catalogEntries.filter(
      (e) =>
        e.name.toLowerCase().includes(needle) ||
        (e.description ?? "").toLowerCase().includes(needle) ||
        e.envRequired.some((k) => k.toLowerCase().includes(needle))
    );
  }, [catalogEntries, catalogQ]);

  const deleteServer = async (s: McpServer) => {
    if (deleting) return;
    setDeleting(s.name);
    try {
      const res = await fetch("/selena/api/mcp", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: s.name }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        messageAr?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.ok) {
        toast({
          title: "الحذف فشل",
          description: data.error?.message ?? "جرّب تاني",
          variant: "destructive",
        });
        return;
      }
      toast({ title: "اتحذف ✓", description: data.messageAr ?? `«${s.name}» مش في قائمتك تاني` });
      await load();
    } catch {
      toast({ title: "الحذف فشل", description: "مش قادر أوصل للسيرفر — جرّب تاني", variant: "destructive" });
    } finally {
      setDeleting(null);
    }
  };

  // ── فحص خادم فعلي (أدمن): POST /api/mcp/servers/{name}/test ──
  const closeTest = useCallback(() => {
    setTestFor(null);
    setTestResult(null);
    testAct.setError(null);
    testAct.setNotice(null);
  }, [testAct]);

  const runTest = useCallback((srv: FleetServer) => {
    setTestFor(srv);
    setTestResult(null);
    testAct.setError(null);
    testAct.setNotice(null);
    void testAct.run({
      id: `test-${srv.name}`,
      path: `/api/mcp/servers/${encodeURIComponent(srv.name)}/test`,
      method: "POST",
    }).then((r) => {
      if (r.ok) setTestResult(normalizeTestResult(r.data));
    });
  }, [testAct]);

  // ── تفعيل/إيقاف (أدمن): PUT /api/mcp/servers/{name}/enabled ──
  const toggleFleetServer = useCallback((srv: FleetServer) => {
    void act.run({
      id: `toggle-${srv.name}`,
      path: `/api/mcp/servers/${encodeURIComponent(srv.name)}/enabled`,
      method: "PUT",
      body: { enabled: !(srv.enabled === true) },
      successAr: srv.enabled === true
        ? `«${srv.name}» اتوقفت (disabled) في هرمس`
        : `«${srv.name}» اتفعّلت (enabled) في هرمس`,
    }).then((r) => {
      if (r.ok) fleetRefresh();
    });
  }, [act, fleetRefresh]);

  // ── حذف (أدمن): DELETE /api/mcp/servers/{name} ──
  const removeFleetServer = useCallback((srv: FleetServer) => {
    void act.run({
      id: `delete-${srv.name}`,
      path: `/api/mcp/servers/${encodeURIComponent(srv.name)}`,
      method: "DELETE",
      successAr: `«${srv.name}» اتشال من أسطول هرمس`,
    }).then((r) => {
      if (r.ok) {
        setFleetConfirmDelete(null);
        fleetRefresh();
      }
    });
  }, [act, fleetRefresh]);

  // ── تثبيت من الكتالوج (أدمن): POST /api/mcp/catalog/install ──
  // الرد honest: الفعل خلفي في هرمس — بنعرض اسم الإجراء/الرسالة الحقيقية.
  const installCatalogEntry = useCallback((entry: CatalogEntry) => {
    void act.run({
      id: `install-${entry.name}`,
      path: "/api/mcp/catalog/install",
      method: "POST",
      body: { name: entry.name, env: {}, enable: true },
    }).then((r) => {
      if (!r.ok) return;
      const d = (r.data && typeof r.data === "object" ? r.data : {}) as Record<string, unknown>;
      const action = [d.action, d.action_name, d.actionName, d.background_action]
        .find((v): v is string => typeof v === "string" && v.trim().length > 0) ?? null;
      const message = typeof d.message === "string" ? d.message : null;
      toast({
        title: `«${entry.name}» قيد التثبيت في الخلفية`,
        description:
          [action ? `إجراء الخلفية: ${action}` : null, message]
            .filter(Boolean)
            .join(" — ") || "التثبيت بيتم في خلفية هرمس — حدّث قائمة الأسطول بعد شوية تشوفه.",
      });
    });
  }, [act]);

  // ── OAuth (أدمن): POST auth → نافذة تفويض → بولينج الحالة ──
  const cancelOauthFlow = useCallback(async (flowId: string | null) => {
    oauthStopRef.current?.();
    if (!flowId) return;
    try {
      await selenaApi.rpc("platform.call", {
        service: "dashboard",
        path: `/api/mcp/oauth/flows/${encodeURIComponent(flowId)}`,
        method: "DELETE",
      });
    } catch {
      // إلغاء على أفضل جهود — لو فشل، الرسالة الأصلية (المهلة/الإلغاء)
      // هي اللي بتتعرض للمستخدم
    }
  }, []);

  const pollOauthFlow = useCallback((flowId: string, serverName: string) => {
    const startedAt = Date.now();
    let stopped = false;
    let hardFailures = 0;
    oauthStopRef.current = () => { stopped = true; };

    const tick = async () => {
      if (stopped) return;
      // مهلة صادقة: ٦٠ ثانية من غير موافقة → إلغاء الفلو في هرمس
      if (Date.now() - startedAt >= 60_000) {
        setOauth({ server: serverName, phase: "timeout", flowId, authUrl: null, detail: null });
        void cancelOauthFlow(flowId);
        return;
      }
      try {
        const res = (await selenaApi.rpc("platform.call", {
          service: "dashboard",
          path: `/api/mcp/oauth/flows/${encodeURIComponent(flowId)}`,
          method: "GET",
        })) as { ok?: boolean; status?: number; data?: unknown };
        const d = res && typeof res === "object" && res.data && typeof res.data === "object"
          ? (res.data as Record<string, unknown>)
          : {};
        const status = typeof d.status === "string" ? d.status.trim().toLowerCase() : "";
        hardFailures = 0;
        if (status === "approved" || status === "ok" || status === "success" || status === "connected") {
          setOauth({ server: serverName, phase: "approved", flowId, authUrl: null, detail: null });
          toast({
            title: "ربط OAuth تم ✓",
            description: `«${serverName}» اتوثّقت عبر OAuth — قائمة الأسطول بتتحدّث`,
          });
          fleetRefresh();
          return;
        }
        if (status === "error" || status === "denied" || status === "failed" || status === "cancelled" || res?.ok === false) {
          setOauth({
            server: serverName,
            phase: "error",
            flowId,
            authUrl: null,
            detail: hermesErrorText(res?.data, `فلو OAuth رجّع حالة ${status || String(res?.status ?? "خطأ")}`),
          });
          return;
        }
        // pending (أو أي حالة انتقالية) → نكمّل متابعة (من غير إعادة
        // رسم كل تكة لو الحالة فعلاً زي ما هي)
        setOauth((prev) =>
          prev && prev.server === serverName && prev.phase !== "pending"
            ? { ...prev, phase: "pending" }
            : prev
        );
      } catch {
        hardFailures += 1;
        if (hardFailures >= 5) {
          setOauth({
            server: serverName,
            phase: "error",
            flowId,
            authUrl: null,
            detail: "فشل الوصول لحالة الفلو ٥ مرات ورا بعض — الفلو ممكن يكون لسه شغال في هرمس",
          });
          return;
        }
      }
      window.setTimeout(() => void tick(), 1500);
    };

    void tick();
  }, [cancelOauthFlow, fleetRefresh]);

  const startOauth = useCallback((srv: FleetServer) => {
    // حاجز النوافذ المنبثقة: window.open لازم يحصل تزامنيًا جوّه معالج
    // الضغطة نفسها — بنفتح نافذة فاضية على طول، ولما رد هرمس يجي
    // برابط التفويض بنوجّهها هناك.
    const popup = window.open("about:blank", "_blank");
    oauthStopRef.current?.();
    setOauth({ server: srv.name, phase: "starting", flowId: null, authUrl: null, detail: null });
    void act.run({
      id: `oauth-${srv.name}`,
      path: `/api/mcp/servers/${encodeURIComponent(srv.name)}/auth`,
      method: "POST",
    }).then((r) => {
      const d = r.data && typeof r.data === "object" ? (r.data as Record<string, unknown>) : {};
      const flowId = typeof d.flow_id === "string" && d.flow_id.trim() ? d.flow_id.trim() : null;
      const authUrl = typeof d.authorization_url === "string" && d.authorization_url.trim() ? d.authorization_url.trim() : null;
      if (!r.ok || !flowId || !authUrl) {
        popup?.close();
        setOauth({
          server: srv.name,
          phase: "error",
          flowId,
          authUrl,
          detail: r.preview === true
            ? "وضع معاينة — ربط OAuth بيتنفذ على الإنتاج بس (سيلينا متوصلة بهرمس هناك)"
            : hermesErrorText(r.data, r.messageAr ?? "رد هرمس ما فيهوش flow_id/authorization_url — الفلو ما بدأش"),
        });
        return;
      }
      if (popup) {
        popup.location.href = authUrl;
      }
      setOauth({
        server: srv.name,
        phase: "pending",
        flowId,
        authUrl,
        detail: popup ? null : "المتصفح حجب النافذة المنبثقة — افتح رابط التفويض من هنا",
      });
      pollOauthFlow(flowId, srv.name);
    });
  }, [act, pollOauthFlow]);

  const cancelOauth = useCallback(() => {
    if (!oauth) return;
    void cancelOauthFlow(oauth.flowId);
    setOauth(null);
  }, [oauth, cancelOauthFlow]);

  const oauthBannerCls =
    oauth?.phase === "approved"
      ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
      : oauth?.phase === "error"
        ? "border-red-400/30 bg-red-400/10 text-red-200"
        : oauth?.phase === "timeout"
          ? "border-amber-400/30 bg-amber-400/10 text-amber-200"
          : "border-violet-400/30 bg-violet-400/10 text-violet-200";

  const fleetBadge = fleetStats.total > 0 ? ` · أسطول هرمس الحقيقي: ${arNum(fleetStats.total)}` : "";

  const content: ReactNode = (
    <>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatCard
          label="سيرفرات MCP مهيأة"
          value={stats.total != null ? arNum(stats.total) : "غير متاح"}
          hint={payload?.preview ? "سيرفراتك الفعلية بس" : "على المنصة كلها"}
        />
        <StatCard
          label="مفعّلة"
          value={stats.active != null ? arNum(stats.active) : "غير متاح"}
          tone={stats.active != null ? "good" : "default"}
          hint={stats.active != null ? "شغالة دلوقتي" : undefined}
        />
        <StatCard
          label="انتضافت منك"
          value={stats.userAdded != null ? arNum(stats.userAdded) : "غير متاح"}
          hint={stats.userAdded != null ? "بتظهر بشارة «بتاعتك»" : undefined}
        />
        <StatCard label="ظاهرة في الصفحة" value={arNum(servers.length)} hint={payload?.preview ? "سيرفراتك المضافة فعليًا" : "من الداشبورد"} />
      </div>

      {fetchedAt ? (
        <p className="mt-2 text-end text-[10px] font-semibold text-sl-dim">
          آخر تحديث ناجح: {arTime(fetchedAt)}
        </p>
      ) : null}

      {payload?.preview ? (
        <p className="mt-1 text-[11px] leading-5 text-sl-dim">
          وضع المعاينة: القائمة المعروضة سيرفراتك انت اللي ضفتها فعليًا (محفوظة في حسابك) — دليل سيرفرات المنصة الكامل بيظهر على الإنتاج من بوابة هيرمس.
        </p>
      ) : null}

      {/* بحث + إضافة — متاحة لكل المستخدمين المسجّلين */}
      <div className="mt-4 flex items-center gap-3">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="ابحث في بوابات MCP بالاسم أو الوصف…"
            aria-label="بحث في بوابات MCP"
            className="h-11 bg-sl-surface ps-10 text-sm"
          />
        </div>
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          aria-label="أضف سيرفر MCP جديد"
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-extrabold text-white transition-opacity hover:opacity-90 sl-grad-bg"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">أضف سيرفر MCP</span>
          <span className="sm:hidden">أضف</span>
        </button>
      </div>

      <SectionCard
        title="سيرفراتك"
        actions={
          <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim tabular-nums">
            {filtered.length} / {servers.length}
          </span>
        }
      >
        <p className="mb-3 text-[11px] leading-5 text-sl-dim">
          السيرفرات المسجلة هنا <strong className="text-sl-ink">parked</strong>: مسجلة في حسابك بس،
          ومش متوصّلة للمحادثات لحد ما الإدارة تثبّتها في هرمس. لو الداشبورد رفض الإضافة
          (مثلًا 403 من حارس هرمس)، مفيش صف مسجّل بيظهر هنا كأنه نجاح — الرفض بيظهر كخطأ صريح.
        </p>
        {filtered.length === 0 ? (
          <EmptyState text={servers.length === 0 ? "لسه مفيش سيرفرات مسجلة في حسابك — أضف سيرفر من الزرار فوق، وهيظهر هنا كـ parked لحد ما الإدارة تثبّته في هرمس." : "مفيش بوابة بالاسم ده — جرّب كلمة تانية أو امسح البحث."} icon="🌐" />
        ) : (
          <div className="slim-scroll grid max-h-96 grid-cols-1 gap-4 overflow-y-auto pe-1 sm:grid-cols-2">
            {filtered.map((s) => (
              <ServerCard
                key={s.id ?? s.name}
                s={s}
                onDelete={s.mine ? deleteServer : undefined}
              />
            ))}
          </div>
        )}
      </SectionCard>

      {/* ═══ V36-2: أسطول هرمس الحقيقي (REUSE_HERMES) ═══ */}
      <SectionCard
        title="أسطول المنصة (قراءة فقط)"
        desc="الأسطول الفعلي المسجّل في هرمس — قراءة فقط: الاسم + عدد الأدوات + الحالة لكل المستخدمين؛ التفاصيل (الرابط/الأمر/متغيرات البيئة) والفحص/التفعيل/الحذف/OAuth للأدمن بس."
        actions={
          <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim tabular-nums">
            {fleet.loading && !fleet.data
              ? "بيحمّل…"
              : fleet.error
                ? "غير متاح"
                : `${arNum(fleetStats.total)} خادم مسجّل`}
          </span>
        }
      >
        {fleet.error ? (
          <ErrorBanner error={`تعذر قراءة أسطول هرمس الحقيقي: ${fleet.error}`} onRetry={fleetRefresh} />
        ) : fleet.loading && !fleet.data ? (
          <PageSkeleton rows={4} />
        ) : (
          <>
            <PreviewNote show={fleet.preview} />

            {/* رسائل أفعال الأسطول (تفعيل/حذف/OAuth/تثبيت) */}
            {act.notice ? (
              <p role="status" className="mb-3 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-2.5 text-xs font-bold text-emerald-200">
                {act.notice}
              </p>
            ) : null}
            {act.error ? (
              <p role="alert" className="mb-3 rounded-2xl border border-red-400/30 bg-red-400/10 px-4 py-2.5 text-xs font-bold text-red-200">
                {act.error}
                <button type="button" onClick={() => act.setError(null)} className="ms-2 underline">إخفاء</button>
              </p>
            ) : null}

            {/* بانر فلو OAuth الجاري */}
            {oauth ? (
              <div
                role="status"
                aria-live="polite"
                className={cn("mb-3 flex flex-wrap items-center gap-2 rounded-2xl border p-3 text-xs font-bold", oauthBannerCls)}
              >
                {oauth.phase === "starting" || oauth.phase === "pending" ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                ) : null}
                <span className="min-w-0 flex-1 leading-5">
                  {oauth.phase === "starting" ? `بنبدأ فلو OAuth لـ«${oauth.server}»…` : null}
                  {oauth.phase === "pending"
                    ? `في انتظار موافقتك على تفويض «${oauth.server}» — بنتابع الحالة كل ١.٥ ثانية (لحد ٦٠ ثانية).${oauth.detail ? ` ${oauth.detail}` : ""}`
                    : null}
                  {oauth.phase === "approved" ? `ربط OAuth لـ«${oauth.server}» اتظبط ✓ — قائمة الأسطول بتتحدّث.` : null}
                  {oauth.phase === "timeout"
                    ? `ممرّت ٦٠ ثانية من غير موافقة على «${oauth.server}» — الفلو اتلغى في هرمس. لو وافقت بعد المهلة، اعمل تحديث للقائمة.`
                    : null}
                  {oauth.phase === "error" ? `ربط OAuth لـ«${oauth.server}» فشل: ${oauth.detail ?? "خطأ غير معروف"}` : null}
                </span>
                {oauth.phase === "pending" && oauth.authUrl ? (
                  <a
                    href={oauth.authUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    dir="ltr"
                    className="h-11 shrink-0 rounded-full border border-violet-300/40 px-3 py-2.5 text-[11px] font-bold text-violet-200 underline-offset-2 hover:underline"
                  >
                    افتح صفحة التفويض
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={oauth.phase === "pending" || oauth.phase === "starting" ? cancelOauth : () => setOauth(null)}
                  className="h-11 shrink-0 rounded-full border border-sl-line px-3 text-[11px] font-bold text-sl-dim transition-colors hover:bg-white/5"
                >
                  {oauth.phase === "pending" || oauth.phase === "starting" ? "إلغاء الربط" : "إخفاء"}
                </button>
              </div>
            ) : null}

            {/* إحصائيات الأسطول — من رد الـAPI بس */}
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              <StatCard
                label="خوادم هرمس المسجّلة"
                value={arNum(fleetStats.total)}
                hint={fleet.preview ? "عيّنة معاينة للأسطول" : "من GET /api/mcp/servers"}
              />
              <StatCard
                label="المفعّلة منها"
                value={arNum(fleetStats.enabled)}
                tone="good"
                hint="enabled:true في الرد"
              />
              <StatCard
                label="أدوات معروفة العدد"
                value={fleetStats.tools != null ? arNum(fleetStats.tools) : "غير متاح"}
                hint={fleetStats.tools != null ? `من ${arNum(fleetStats.knownCount)} خادم عددها معروف` : "الرد ما فيهوش عدّاد أدوات"}
              />
            </div>

            {/* ملخص التدقيق الحي (لقطة — لا أرقام حية) */}
            <div className="mt-3 rounded-2xl border border-sl-line/60 bg-white/[0.02] p-3 text-xs leading-5">
              <p className="font-bold text-sl-ink">
                تدقيق حي {MCP_TESTED_AT} للمفعّلة ({arNum(MCP_TESTED_SUMMARY.totalEnabled)} خادم):{" "}
                {arNum(MCP_TESTED_SUMMARY.working)} شغال ببيانات حقيقية ·{" "}
                {arNum(MCP_TESTED_SUMMARY.preview)} معاينة فقط ·{" "}
                {arNum(MCP_TESTED_SUMMARY.gated)} محجوب باعتماد/دفع ·{" "}
                {arNum(MCP_TESTED_SUMMARY.broken)} معطّل ·{" "}
                {arNum(MCP_TESTED_SUMMARY.notTestable)} غير قابل للاختبار هنا.
              </p>
              <p className="mt-1 text-sl-dim">
                كل صف مفعّل يحمل شارة تدقيق ودليل الاستدعاء المختبر أدناه. الخوادم المعطّلة (١٣٧ في الإعداد)
                بلا شارة: أدواتها غير معروفة من أي سطح حي (ليست صفرًا) ولم تُختبر فرديًا. خوادم إضافة خارج عدّ MCP:{" "}
                gs وmaqami-travel شغالان بفحص قراءة، وsearch لم يُختبر بالاستدعاء — تظهر شاراتها على صفوفها إن وردت في الأسطول.
              </p>
              <p className="mt-1 text-sl-dim">
                تنبيه أرقام: «٥٢٦ أداة» في الكتالوج ليست عددًا حيًا (مجموع ٣٢٣ مدخل كتالوج منها ١٤٣ غير مهيّأ، بلقطات قديمة)؛
                و«٨٩٥» في tool_search ليست إجمالي الأدوات بل حجم فهرس الأدوات المؤجلة فقط. الأرقام الحية هي أرقام الداشبورد أعلاه فقط.
                التشغيل الحي يتم من الشات (زر «استخدم في الشات») — لا زر تشغيل مباشر في الصفحة لأن مسار /selena/api/mcp بلا مسار تنفيذ أدوات.
              </p>
            </div>

            {/* بحث الأسطول (فلترة على العميل) */}
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
              <Input
                value={fleetQ}
                onChange={(e) => setFleetQ(e.target.value)}
                placeholder="ابحث في الأسطول بالاسم أو الحالة…"
                aria-label="بحث في أسطول خوادم MCP الحقيقي"
                className="h-11 bg-sl-bg ps-10 text-sm"
              />
            </div>

            {/* القائمة — أول ٥٠ + تحميل المزيد */}
            {fleetFiltered.length === 0 ? (
              <div className="mt-3">
                <EmptyState
                  text={fleetServers.length === 0
                    ? "أسطول هرمس رجّع صفر خوادم — اعمل تحديث أو بص في اللوجات."
                    : "مفيش خادم في الأسطول بالاسم ده — جرّب كلمة تانية."}
                  icon="🛰"
                />
              </div>
            ) : (
              <>
                <ul
                  role="list"
                  aria-label="خوادم أسطول MCP الحقيقي"
                  className="slim-scroll mt-3 flex max-h-96 flex-col gap-2 overflow-y-auto pe-1"
                >
                  {fleetFiltered.slice(0, fleetVisible).map((srv) => (
                    <FleetServerRow
                      key={srv.name}
                      srv={srv}
                      isAdmin={isAdmin}
                      busy={
                        act.pending === `toggle-${srv.name}` ||
                        act.pending === `delete-${srv.name}` ||
                        act.pending === `oauth-${srv.name}` ||
                        testAct.pending === `test-${srv.name}`
                      }
                      confirmingDelete={fleetConfirmDelete === srv.name}
                      onTest={() => runTest(srv)}
                      onToggle={() => toggleFleetServer(srv)}
                      onRequestDelete={() => setFleetConfirmDelete(srv.name)}
                      onCancelDelete={() => setFleetConfirmDelete(null)}
                      onConfirmDelete={() => removeFleetServer(srv)}
                      onOauth={() => startOauth(srv)}
                      onUseInChat={() => useInChat(srv)}
                    />
                  ))}
                </ul>
                {fleetFiltered.length > fleetVisible ? (
                  <button
                    type="button"
                    onClick={() => setFleetVisible((v) => v + 50)}
                    aria-label="عرض ٥٠ خادم زيادة من الأسطول"
                    className="mt-3 h-11 w-full rounded-2xl border border-sl-line text-xs font-bold text-sl-dim transition-colors hover:bg-white/5"
                  >
                    اعرض ٥٠ زيادة (باقي {arNum(fleetFiltered.length - fleetVisible)})
                  </button>
                ) : null}
                <p className="mt-2 text-[10px] font-semibold text-sl-dim tabular-nums">
                  {arNum(Math.min(fleetVisible, fleetFiltered.length))} / {arNum(fleetFiltered.length)} ظاهرة
                  {fleetQ.trim() ? ` (من ${arNum(fleetStats.total)} في الأسطول)` : ""}
                </p>
              </>
            )}

            {!isAdmin ? (
              <p className="mt-2 text-[10px] leading-5 text-sl-dim">
                أفعال الفحص/التفعيل/الحذف/ربط OAuth متاحة للأدمن بس — غير الأدمن بياخد 403 من الباك-إند لو حاول.
              </p>
            ) : null}
          </>
        )}
      </SectionCard>

      {/* ═══ V36-2: كتالوج MCP المعتمد (GET /api/mcp/catalog) ═══ */}
      <SectionCard
        title="كتالوج MCP المعتمد"
        desc="مداخل الكتالوج الرسمي في هرمس (GET /api/mcp/catalog) — التثبيت للأدمن بس وبيحصل في الخلفية."
        actions={
          <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim tabular-nums">
            {catalog.loading && !catalog.data
              ? "بيحمّل…"
              : catalog.error
                ? "غير متاح"
                : `${arNum(catalogEntries.length)} مدخل`}
          </span>
        }
      >
        {catalog.error ? (
          <ErrorBanner error={`تعذر قراءة كتالوج MCP: ${catalog.error}`} onRetry={catalog.refresh} />
        ) : catalog.loading && !catalog.data ? (
          <PageSkeleton rows={3} />
        ) : (
          <>
            <PreviewNote show={catalog.preview} />

            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
              <Input
                value={catalogQ}
                onChange={(e) => setCatalogQ(e.target.value)}
                placeholder="ابحث في الكتالوج بالاسم أو الوصف أو متغير بيئة…"
                aria-label="بحث في كتالوج MCP المعتمد"
                className="h-11 bg-sl-bg ps-10 text-sm"
              />
            </div>

            {catalogFiltered.length === 0 ? (
              <div className="mt-3">
                <EmptyState
                  text={catalogEntries.length === 0
                    ? "كتالوج هرمس رجّع صفر مداخل — اعمل تحديث."
                    : "مفيش مدخل بالاسم ده — جرّب كلمة تانية."}
                  icon="🗂"
                />
              </div>
            ) : (
              <>
                <ul
                  role="list"
                  aria-label="مداخل كتالوج MCP المعتمد"
                  className="slim-scroll mt-3 flex max-h-96 flex-col gap-2 overflow-y-auto pe-1"
                >
                  {catalogFiltered.slice(0, catalogVisible).map((entry) => (
                    <li key={entry.name} className="flex flex-col gap-2 rounded-2xl border border-sl-line bg-sl-bg p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p dir="ltr" title={entry.name} className="truncate text-start font-mono text-xs font-extrabold text-sl-ink">
                            {entry.name}
                          </p>
                          {entry.description ? (
                            <p className="mt-0.5 text-[11px] leading-5 text-sl-dim">{entry.description}</p>
                          ) : null}
                        </div>
                        {isAdmin ? (
                          <button
                            type="button"
                            onClick={() => installCatalogEntry(entry)}
                            disabled={act.pending === `install-${entry.name}`}
                            aria-label={`تثبيت ${entry.name} من كتالوج هرمس`}
                            title="تثبيت من كتالوج هرمس (POST /api/mcp/catalog/install) — بيتم في الخلفية"
                            className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-extrabold text-white transition-opacity hover:opacity-90 disabled:opacity-50 sl-grad-bg"
                          >
                            {act.pending === `install-${entry.name}` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            تثبيت
                          </button>
                        ) : null}
                      </div>
                      {isAdmin && entry.envRequired.length ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] font-bold text-sl-dim">متغيرات مطلوبة:</span>
                          {entry.envRequired.slice(0, 4).map((k) => (
                            <span
                              key={k}
                              dir="ltr"
                              title={`متغير بيئة مطلوب: ${k}`}
                              className="rounded-full bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300"
                            >
                              {k}
                            </span>
                          ))}
                          {entry.envRequired.length > 4 ? (
                            <span className="text-[10px] font-bold text-sl-dim tabular-nums">
                              +{arNum(entry.envRequired.length - 4)}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {catalogFiltered.length > catalogVisible ? (
                  <button
                    type="button"
                    onClick={() => setCatalogVisible((v) => v + 30)}
                    aria-label="عرض ٣٠ مدخل زيادة من الكتالوج"
                    className="mt-3 h-11 w-full rounded-2xl border border-sl-line text-xs font-bold text-sl-dim transition-colors hover:bg-white/5"
                  >
                    اعرض ٣٠ زيادة (باقي {arNum(catalogFiltered.length - catalogVisible)})
                  </button>
                ) : null}
              </>
            )}
          </>
        )}
      </SectionCard>

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">MCP — البوابات</strong> هي امتداد سيلينا للعالم الخارجي: كل بوابة بتزوّد
        المنصة بأدوات زي جيت هب وبلاي رايت وإكسا. المتصلة شغالة في جلسات الوكلاء، والمتوقفة (parked) متسجلة
        بس مش مفعّلة. زر «أضف سيرفر MCP» فوق متاح لكل المستخدمين المسجّلين — سيرفراتك بتظهر بشارة «بتاعتك»
        وتقدر تحذفها في أي وقت.
        <br />
        <strong className="text-sl-ink">أسطول هرمس الحقيقي</strong> فوق هو قائمة الخوادم الفعلية المسجّلة في
        <span dir="ltr" className="font-mono text-emerald-200"> GET /api/mcp/servers</span> عند هرمس — والأدمن يقدر
        يفحص أي خادم فعليًا (probe لـ tools/list)، يفعّله/يوقفه، يمسحه، ويربط OAuth للخوادم البعيدة. الكتالوج
        المعتمد من <span dir="ltr" className="font-mono text-emerald-200">GET /api/mcp/catalog</span> — والتثبيت منه
        بيحصل في خلفية هرمس.
      </p>

      <AddServerDialog open={addOpen} onOpenChange={setAddOpen} onDone={load} />

      {/* ═══ نتيجة فحص الخادم (أدمن) ═══ */}
      <Dialog open={testFor !== null} onOpenChange={(o) => { if (!o) closeTest(); }}>
        <DialogContent
          showCloseButton={false}
          className="gap-3 rounded-2xl border-sl-line bg-sl-surface p-4 text-sl-ink sm:max-w-md sm:p-5"
        >
          <DialogHeader className="text-start">
            <div className="flex items-start justify-between gap-2">
              <DialogTitle className="text-base font-extrabold text-sl-ink">🔎 فحص خادم MCP</DialogTitle>
              <button
                type="button"
                onClick={closeTest}
                aria-label="إغلاق نتيجة الفحص"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <DialogDescription className="text-xs leading-5 text-sl-dim">
              فحص حقيقي لـ<span dir="ltr" className="font-mono text-sl-ink">{testFor?.name}</span> — هرمس بيعمل probe
              حي لـ<span dir="ltr" className="font-mono">tools/list</span> على الخادم ده.
            </DialogDescription>
          </DialogHeader>

          {testFor && testAct.pending === `test-${testFor.name}` ? (
            <p role="status" className="flex items-center gap-2 rounded-xl border border-sl-line bg-sl-bg p-3 text-xs font-bold text-sl-dim">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              بنفحص الخادم فعليًا — ده probe حي وممكن ياخد ثواني…
            </p>
          ) : null}

          {testFor && !testAct.pending && testResult ? (
            testResult.ok ? (
              <div className="flex flex-col gap-2 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3">
                <p className="text-xs font-extrabold text-emerald-200">الفحص نجح ✓ — الخادم رد على tools/list</p>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-emerald-200">
                  <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 tabular-nums">
                    {testResult.toolsCount != null ? `${arNum(testResult.toolsCount)} أداة مكتشفة` : "عدد الأدوات مش في الرد"}
                  </span>
                  {testResult.latencyMs != null ? (
                    <span dir="ltr" className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 tabular-nums">
                      {testResult.latencyMs}ms
                    </span>
                  ) : null}
                </div>
                {testResult.toolNames.length ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-bold text-sl-dim">أمثلة أدوات:</span>
                    {testResult.toolNames.map((t) => (
                      <span
                        key={t}
                        dir="ltr"
                        className="max-w-40 truncate rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] font-bold text-sl-ink"
                        title={t}
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <div role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs leading-5 text-red-200">
                <p className="font-extrabold">الفحص فشل — الخطأ الحقيقي من هرمس:</p>
                <p dir="auto" className="mt-1 break-words font-mono text-[11px]">
                  {testResult.error ?? "خطأ غير معروف (الرد ما فيهوش نص خطأ)"}
                </p>
              </div>
            )
          ) : null}

          {testFor && !testAct.pending && !testResult && testAct.error ? (
            <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs font-bold leading-5 text-red-200">
              {testAct.error}
            </p>
          ) : null}
          {testFor && !testAct.pending && !testResult && testAct.notice ? (
            <p role="status" className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold leading-5 text-amber-200">
              {testAct.notice}
            </p>
          ) : null}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={closeTest}
              aria-label="إغلاق نتيجة الفحص"
              className="h-11 rounded-xl border border-sl-line px-4 text-sm font-bold text-sl-dim transition-colors hover:bg-white/5"
            >
              تمام
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );

  return (
    <PageFrame
      title="MCP — البوابات"
      icon="🌐"
      subtitle={
        error || payload?.fallback
          ? "دليل سيرفرات MCP — الأعداد غير متاحة دلوقتي"
          : stats.total != null
            ? `دليل سيرفرات MCP — ${arNum(stats.total)} مهيأ${stats.active != null ? ` · ${arNum(stats.active)} مفعّل` : ""}${fleetBadge}`
            : `دليل سيرفرات MCP${fleetBadge}`
      }
      actions={<RefreshBtn onClick={() => { load(); fleetRefresh(); }} loading={loading || fleet.loading} />}
    >
      {error ? (
        <ErrorBanner error={`تعذر قراءة دليل البوابات: ${error}`} onRetry={load} />
      ) : (
        <PreviewNote show={Boolean(payload?.preview)} />
      )}
      {payload?.fallback ? (
        <div
          role="status"
          className="mb-3 mt-2 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-semibold text-amber-200"
        >
          داشبورد المنصة مش متاح دلوقتي — بتشوف قائمة محلية للدليل، والأعداد الحية غير متاحة (معروضة كـ«غير متاح» فوق).
        </div>
      ) : null}
      {loading && !payload ? <PageSkeleton rows={6} /> : content}
    </PageFrame>
  );
}
