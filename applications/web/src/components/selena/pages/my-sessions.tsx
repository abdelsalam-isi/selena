// ═══════════════════════════════════════════════════════════════════
// جلساتي (🗂) — جلسات هيرمس الحقيقية للمستخدم العادي (T2-BUILD-SESSIONS).
// بيانات مباشرة من Runtime عبر وكيل سيلينا المباشر (T2-FIX-SESSIONS-
// ROUTES): GET /selena/api/sessions (قائمة) + /messages (رسائل) +
// /sessions/{id} (تفاصيل) — نفس الحقول snake_case اللي هرمس بيرجعها.
//
// • بحث (q بيتمرر لهيرمس + فلترة محلية على العنوان/المعاينة لأن
//   endpoint القايمة بيتجاهل q دلوقتي — البحث الكامل FTS5 مسار
//   أدمن هناك).
// • فلاتر: أرشفة (الكل/النشطة/المؤرشفة) + مصدر (selena/cron/tui/…).
// • كارت تفاصيل (Sheet) فيه الميتاداتا + آخر الرسائل + أفعال:
//   فتح في الشات (تعبئة رسائل الجلسة في محادثة سيلينا) · إعادة
//   تسمية · أرشفة · تثبيت · حذف — كلها أفعال حقيقية عبر routes
//   /selena/api/sessions/{id}.
// V36: مفيش بيانات وهمية — الفشل/المعاينة = حالة خطأ/فراغ صادقة.
// W2-B (تحديث أكتوبر-١٥): فعل «ضغط السياق» يدويًا لكل جلسة — RPC
// session.compress عند هرمس عبر /selena/api/sessions/compress + شارة
// «مضغوط ×N» لما هرمس يرجّع عدد مرات الضغط في صف الجلسة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2,
  MessageSquare,
  MessagesSquare,
  Pencil,
  Trash2,
  Wrench,
  Archive,
  ArchiveRestore,
  Pin,
  PinOff,
  ListChecks,
  Eraser,
  Scissors,
  Shrink,
  Upload,
  Download,
  Power,
  LayoutGrid,
  List,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  PageFrame,
  RefreshBtn,
  StatCard,
  SectionCard,
  DataRow,
  PageSkeleton,
  ErrorBanner,
  EmptyState,
  PreviewNote,
} from "./page-kit";
import { selenaApi } from "@/lib/selena/client";
import { useSelena } from "@/lib/selena/store";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// ─── الحد الأقصى للصفحة الواحدة ───────────────────────────────────
const LIMIT = 24;

// ─── أنواع صف هيرمس الحقيقي (snake_case — زي ما بيرجعه) ───────────
interface SessionRow {
  id: string;
  title: string;
  source: string;
  userId: string;
  model: string;
  profileName: string;
  startedAt: number; // epoch seconds
  lastActive: number; // epoch seconds
  endedAt: number | null;
  messageCount: number;
  toolCallCount: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
  isActive: boolean;
  archived: boolean;
  pinned: boolean;
  preview: string;
  // W2-B: عدد مرات ضغط السياق (compression_count لو هرمس رجّعه في
  // الصف) — null = غير معروف → مفيش شارة (ممنوع اختلاق بيانات)
  compressionCount: number | null;
}

interface PreviewMessage {
  role: "user" | "assistant";
  content: string;
  ts: number;
}

// ─── أدوات تنسيق عربية (نفس نمط sessions.tsx) ─────────────────────
const arNum = (n: number): string => Math.round(n).toLocaleString("ar-EG");
const rtf = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });
const compactAr = new Intl.NumberFormat("ar", { notation: "compact", maximumFractionDigits: 1 });
const dtf = new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short" });

const formatTokens = (n: number): string => compactAr.format(Math.max(0, n));

function arAgoTs(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const min = Math.round((Date.now() - ts * 1000) / 60_000);
  if (min < 1) return "الآن";
  if (min < 60) return rtf.format(-min, "minute");
  const hr = Math.round(min / 60);
  if (hr < 24) return rtf.format(-hr, "hour");
  return rtf.format(-Math.round(hr / 24), "day");
}

function arDateTs(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  return dtf.format(new Date(ts * 1000));
}

// ─── خريطة المصدر ─────────────────────────────────────────────────
const SOURCE_LABELS: Record<string, string> = {
  selena: "سيلينا",
  cron: "مجدولة",
  tui: "طرفية",
  tool: "أداة",
  common: "مشتركة",
};
const sourceLabel = (s: string): string => SOURCE_LABELS[s] ?? (s || "—");

// ─── طبقة تطبيع دفاعية (snake_case الحقيقي) ───────────────────────
type Obj = Record<string, unknown>;

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}
function str(v: unknown): string {
  if (typeof v === "string" && v.trim() !== "") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return "";
}
function bool(v: unknown): boolean {
  return v === true || v === 1 || v === "1" || v === "true";
}

function normalizeRow(raw: unknown): SessionRow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Obj;
  const id = str(r.id);
  if (!id) return null;
  const startedAt = num(r.started_at) ?? 0;
  return {
    id,
    title: str(r.title) || "جلسة بدون عنوان",
    source: str(r.source),
    userId: str(r.user_id),
    model: str(r.model),
    profileName: str(r.profile_name) || str(r.profile),
    startedAt,
    lastActive: num(r.last_active) ?? num(r.last_activity_at) ?? startedAt,
    endedAt: num(r.ended_at),
    messageCount: num(r.message_count) ?? 0,
    toolCallCount: num(r.tool_call_count) ?? 0,
    inputTokens: num(r.input_tokens) ?? 0,
    outputTokens: num(r.output_tokens) ?? 0,
    reasoningTokens: num(r.reasoning_tokens) ?? 0,
    costUsd: num(r.estimated_cost_usd) ?? 0,
    isActive: bool(r.is_active),
    archived: bool(r.archived),
    pinned: bool(r.pinned),
    preview: str(r.preview),
    compressionCount: num(r.compression_count) ?? num(r.compressions) ?? null,
  };
}

/** شارة حالة الجلسة — نفس ستايل StatusBadge بألوان محددة (نشطة/مؤرشفة/منتهية) */
function SessionStateBadge({ isActive, archived }: { isActive: boolean; archived: boolean }) {
  const { label, cls } = isActive
    ? { label: "نشطة", cls: "bg-emerald-400/15 text-emerald-300" }
    : archived
      ? { label: "مؤرشفة", cls: "bg-amber-400/15 text-amber-300" }
      : { label: "منتهية", cls: "bg-white/10 text-sl-dim" };
  return <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", cls)}>{label}</span>;
}

/** تنضيف كتل [[...]] (كتل الأدوات/النظام) من نص المعاينة */
const stripBlocks = (s: string): string => s.replace(/\[\[[\s\S]*?\]\]/g, " ").replace(/\s+/g, " ").trim();

// ─── الصفحة ───────────────────────────────────────────────────────
type ArchivedFilter = "exclude" | "only" | "include";

export default function MySessionsPage() {
  // ── الشات: فتح الجلسة كمحادثة سيلينا ──
  const selectConversation = useSelena((s) => s.selectConversation);
  const closePage = useSelena((s) => s.closePage);
  const refreshConversations = useSelena((s) => s.refreshConversations);

  // ── حالة القايمة ──
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [tick, setTick] = useState(0);

  // ── الفلاتر ──
  const [q, setQ] = useState("");
  const [qDeb, setQDeb] = useState("");
  const [archivedFilter, setArchivedFilter] = useState<ArchivedFilter>("include");
  const [source, setSource] = useState("");

  // ── كارت التفاصيل ──
  const [selected, setSelected] = useState<SessionRow | null>(null);
  const [detail, setDetail] = useState<Obj | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [msgs, setMsgs] = useState<PreviewMessage[]>([]);
  const [msgsLoading, setMsgsLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // ── إعادة تسمية ──
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // بحث debounce 400ms
  useEffect(() => {
    const t = setTimeout(() => setQDeb(q), 400);
    return () => clearTimeout(t);
  }, [q]);

  // ── جلب صفحة من هيرمس (قائمة حقيقية عبر وكيل /selena/api/sessions) ──
  const fetchSessions = useCallback(
    async (offsetVal: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        // وكيل مباشر (route سيرفر سيلينا) — order:"recent" بيرتب بآخر
        // نشاط (last_active) وهو الأنسب لصفحة جلسات
        const d = (await selenaApi.sessionsList({
          limit: LIMIT,
          offset: offsetVal,
          order: "recent",
          ...(qDeb.trim() ? { q: qDeb.trim() } : {}),
          archived: archivedFilter,
          ...(source ? { source } : {}),
        })) as Obj;
        const raw = Array.isArray(d.sessions) ? d.sessions : [];
        const norm = raw.map(normalizeRow).filter((x): x is SessionRow => x !== null);
        setPreview(false);
        setTotal(num(d.total) ?? norm.length);
        setRows((prev) => (append ? [...prev, ...norm] : norm));
      } catch (err) {
        if (!append) {
          setRows([]);
          setTotal(0);
          // 503 = الجسر متاح على الإنتاج بس → وضع معاينة صادق بدون بيانات
          setPreview((err as { status?: number })?.status === 503);
        }
        setError((err as Error)?.message ?? "فشل النداء");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [qDeb, archivedFilter, source]
  );

  // أول تحميل + أي تغيير فلاتر/تحديث → صفحة أولى
  useEffect(() => {
    void fetchSessions(0, false);
  }, [fetchSessions, tick]);

  const loadMore = useCallback(() => {
    void fetchSessions(rows.length, true);
  }, [fetchSessions, rows.length]);

  // فلترة محلية للبحث (endpoint القايمة بيتجاهل q — الفلترة الكاملة
  // على العنوان/المعاينة عشان البحث يشتغل فعلًا للمستخدم)
  const visible = useMemo(() => {
    const needle = qDeb.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter(
      (r) =>
        r.title.toLowerCase().includes(needle) ||
        r.preview.toLowerCase().includes(needle) ||
        r.model.toLowerCase().includes(needle)
    );
  }, [rows, qDeb]);

  // إحصائيات (على الصفوف المحمّلة — أرقام حقيقية بس)
  const activeCount = rows.filter((r) => r.isActive).length;
  const totalMessages = rows.reduce((a, r) => a + r.messageCount, 0);
  const totalTools = rows.reduce((a, r) => a + r.toolCallCount, 0);

  // ── تفاصيل الجلسة المحددة (GET /selena/api/sessions/{id}) ──
  useEffect(() => {
    if (!selected) {
      setDetail(null);
      setMsgs([]);
      return;
    }
    let alive = true;
    setDetailLoading(true);
    setMsgsLoading(true);
    setDetail(null);
    setMsgs([]);
    (async () => {
      // ١) التفاصيل النظيفة (بدون الحقول الضخمة) من route سيلينا
      try {
        const r = await fetch(`/selena/api/sessions/${encodeURIComponent(selected.id)}`, {
          cache: "no-store",
        });
        if (!alive) return;
        if (r.ok) {
          const j = (await r.json().catch(() => null)) as Obj | null;
          setDetail(j && typeof j === "object" ? j : null);
        }
      } catch {
        /* التفاصيل اختيارية — الميتاداتا الأساسية من صف القايمة */
      } finally {
        if (alive) setDetailLoading(false);
      }
      // ٢) آخر الرسائل (أحدث-أولا) عبر وكيل /selena/api/sessions/{id}/messages
      try {
        const res = await selenaApi.sessionMessages(selected.id, { limit: 8, order: "latest" });
        if (!alive) return;
        const list = Array.isArray(res?.messages) ? res.messages : [];
        const norm: PreviewMessage[] = [];
        for (const m of list) {
          if (!m || typeof m !== "object") continue;
          const mo = m as Obj;
          const role = str(mo.role);
          if (role !== "user" && role !== "assistant") continue; // صفوف tool خارج المعاينة
          const content = str(mo.content);
          if (!content.trim()) continue; // كوابيس استدعاء الأدوات
          norm.push({ role, content, ts: num(mo.timestamp) ?? 0 });
        }
        setMsgs(norm);
      } catch {
        if (alive) setMsgs([]);
      } finally {
        if (alive) setMsgsLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [selected]);

  const closeSheet = useCallback(() => {
    setSelected(null);
  }, []);

  // ── أفعال ──
  const openInChat = useCallback(async () => {
    if (!selected || busy) return;
    setBusy("open");
    try {
      const r = await selenaApi.sessionsOpen(selected.id);
      await refreshConversations().catch(() => undefined);
      await selectConversation(r.conversationId);
      closePage();
    } catch (err) {
      toast({
        title: "تعذر فتح الجلسة في الشات",
        description: (err as Error)?.message ?? "جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  }, [selected, busy, refreshConversations, selectConversation, closePage]);

  const doRename = useCallback(async () => {
    if (!selected || busy) return;
    const title = renameValue.trim().slice(0, 80);
    if (!title) return;
    setBusy("rename");
    try {
      await selenaApi.sessionPatch(selected.id, { title });
      setSelected((s) => (s ? { ...s, title } : s));
      toast({ title: "اسم الجلسة اتحدث", description: title });
      setRenameOpen(false);
      refresh();
    } catch (err) {
      toast({
        title: "تعذر تعديل الاسم",
        description: (err as Error)?.message ?? "جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  }, [selected, busy, renameValue, refresh]);

  const toggleArchived = useCallback(async () => {
    if (!selected || busy) return;
    setBusy("archive");
    try {
      await selenaApi.sessionPatch(selected.id, { archived: !selected.archived });
      setSelected((s) => (s ? { ...s, archived: !s.archived } : s));
      toast({ title: !selected.archived ? "الجلسة اتحطّت في الأرشيف" : "الجلسة خرجت من الأرشيف" });
      refresh();
    } catch (err) {
      toast({
        title: "تعذر تعديل الأرشفة",
        description: (err as Error)?.message ?? "جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  }, [selected, busy, refresh]);

  const togglePinned = useCallback(async () => {
    if (!selected || busy) return;
    setBusy("pin");
    try {
      await selenaApi.sessionPatch(selected.id, { pinned: !selected.pinned });
      setSelected((s) => (s ? { ...s, pinned: !s.pinned } : s));
      toast({ title: !selected.pinned ? "الجلسة اتثبتّت" : "التثبيت اتشال" });
      refresh();
    } catch (err) {
      toast({
        title: "تعذر تعديل التثبيت",
        description: (err as Error)?.message ?? "جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  }, [selected, busy, refresh]);

  const doDelete = useCallback(async () => {
    if (!selected || busy) return;
    setBusy("delete");
    try {
      await selenaApi.sessionDelete(selected.id);
      toast({ title: "الجلسة اتمسحت من هيرمس", description: "المحادثات المحلية بتفضل موجودة (فك ارتباط بس)" });
      closeSheet();
      refresh();
    } catch (err) {
      toast({
        title: "تعذر مسح الجلسة",
        description: (err as Error)?.message ?? "جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  }, [selected, busy, closeSheet, refresh]);

  // ── W2-B (تحديث أكتوبر-١٥): ضغط سياق الجلسة يدويًا — session.compress
  // عند هرمس عبر /selena/api/sessions/compress. رد هرمس زي ما هو:
  // status=compressed|aborted|pending أو lock_held (تبادل شغال ماسك
  // القفل) — كله بيتعرض صادق ومفيش حاجة بتكسر الصفحة. ──
  const doCompress = useCallback(async () => {
    if (!selected || busy) return;
    setBusy("compress");
    try {
      const r = await selenaApi.sessionCompress(selected.id);
      const res = (r?.result ?? {}) as Obj;
      // قفل ماسك (تبادل شغال): رد هرمس الصادق — مش خطأ
      if (res.lock_held === true || res.compressed === false) {
        toast({
          title: "الضغط اتأجل — الجلسة شغالة",
          description: str(res.message) || "في تبادل شغال ماسك الجلسة — جرّب تاني بعد ما يخلص.",
        });
        return;
      }
      const status = str(res.status);
      const beforeMsgs = num(res.before_messages) ?? 0;
      const afterMsgs = num(res.after_messages) ?? 0;
      const beforeTok = num(res.before_tokens) ?? 0;
      const afterTok = num(res.after_tokens) ?? 0;
      if (status === "pending") {
        toast({
          title: "الضغط شغال في الخلفية",
          description: "الجلسة بتشتغل على عامل معزول — الضغط هيتم هناك وهيرمس يسجّله.",
        });
        return;
      }
      if (status === "aborted") {
        toast({
          title: "هيرمس وقف الضغط",
          description: `قبل ${arNum(beforeMsgs)} رسالة · ${formatTokens(beforeTok)} توكن — الضغط اتوقف (شوف إشعار الفشل عند هرمس).`,
          variant: "destructive",
        });
        return;
      }
      // نجاح (أو رد بدون حالة صريحة) — أرقام حقيقية من البوابة
      setSelected((s) => (s ? { ...s, compressionCount: (s.compressionCount ?? 0) + 1 } : s));
      toast({
        title: "سياق الجلسة اتضغط",
        description:
          beforeMsgs || afterMsgs || beforeTok || afterTok
            ? `رسائل ${arNum(beforeMsgs)} بقت ${arNum(afterMsgs)} · توكن ${formatTokens(beforeTok)} بقت ${formatTokens(afterTok)}`
            : "هرمس ضغط السياق — الجلسة بتفضل بنفس المعرّف",
      });
      refresh();
    } catch (err) {
      toast({
        title: "تعذر ضغط السياق",
        description: (err as Error)?.message ?? "جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  }, [selected, busy, refresh]);

  // ═══ PARITY (2026-10-05): تاب + تحديد جماعي + عمليات جماعية + استيراد/تصدير + بوابة ═══
  const [tab, setTab] = useState<"overview" | "list">("list");
  const [selIds, setSelIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);
  const [pruneOpen, setPruneOpen] = useState(false);
  const [pruneDays, setPruneDays] = useState(30);
  const [gw, setGw] = useState<{ running?: boolean; state?: string } | null>(null);
  const [gwBusy, setGwBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const toggleSel = (id: string) =>
    setSelIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const callJson = async (path: string, method = "GET", body?: unknown) => {
    const res = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(String((data as { error?: { message?: string } })?.error?.message ?? `فشل (${res.status})`));
    return data;
  };

  const doBulkDelete = useCallback(async () => {
    if (!selIds.length || bulkBusy) return;
    setBulkBusy("bulk");
    try {
      const d2 = await callJson("/selena/api/sessions/bulk-delete", "POST", { ids: selIds });
      toast({ title: `اتمسح ${arNum(Number(d2.deleted ?? selIds.length))} جلسة` });
      setSelIds([]);
      refresh();
    } catch (e) {
      toast({ title: "تعذر الحذف الجماعي", description: (e as Error).message, variant: "destructive" });
    } finally { setBulkBusy(null); }
  }, [selIds, bulkBusy, refresh]);

  const doDeleteEmpty = useCallback(async () => {
    if (bulkBusy) return;
    setBulkBusy("empty");
    try {
      const d2 = await callJson("/selena/api/sessions/empty", "DELETE");
      toast({ title: `اتمسح ${arNum(Number(d2.deleted ?? 0))} جلسة فاضية` });
      refresh();
    } catch (e) {
      toast({ title: "تعذر تفريغ الجلسات الفاضية", description: (e as Error).message, variant: "destructive" });
    } finally { setBulkBusy(null); }
  }, [bulkBusy, refresh]);

  const doPrune = useCallback(async () => {
    if (bulkBusy) return;
    setBulkBusy("prune");
    try {
      const d2 = await callJson("/selena/api/sessions/prune", "POST", { older_than_days: pruneDays });
      toast({ title: `اتشال ${arNum(Number(d2.removed ?? 0))} جلسة قديمة` });
      setPruneOpen(false);
      refresh();
    } catch (e) {
      toast({ title: "تعذر التقليم", description: (e as Error).message, variant: "destructive" });
    } finally { setBulkBusy(null); }
  }, [bulkBusy, pruneDays, refresh]);

  const exportSession = useCallback((sid: string) => {
    window.open(`/selena/api/sessions/${encodeURIComponent(sid)}/export`, "_blank", "noopener");
  }, []);

  const importFromFile = useCallback(async (f: File) => {
    setBulkBusy("import");
    try {
      const text = await f.text();
      const parsed = JSON.parse(text) as unknown;
      const list = Array.isArray(parsed) ? parsed : ((parsed as { sessions?: unknown[] })?.sessions ?? []);
      const d2 = await callJson("/selena/api/sessions/import", "POST", { sessions: list });
      toast({ title: `اتستورد ${arNum(Number((d2 as { imported?: number }).imported ?? list.length))} جلسة` });
      refresh();
    } catch (e) {
      toast({ title: "تعذر الاستيراد", description: (e as Error).message, variant: "destructive" });
    } finally { setBulkBusy(null); }
  }, [refresh]);

  const loadGateway = useCallback(async () => {
    try {
      const r = await selenaApi.rpc("platform.call", { service: "dashboard", path: "/api/status", method: "GET" }) as { data?: { gateway_running?: boolean; gateway_state?: string } };
      setGw({ running: Boolean(r?.data?.gateway_running), state: String(r?.data?.gateway_state ?? "") });
    } catch { setGw(null); }
  }, []);

  useEffect(() => { void loadGateway(); }, [loadGateway]);

  const restartGateway = useCallback(async () => {
    setGwBusy(true);
    try {
      await selenaApi.rpc("platform.call", { service: "dashboard", path: "/api/gateway/restart", method: "POST" });
      toast({ title: "البوابة بتعيد التشغيل" });
      setTimeout(() => void loadGateway(), 3000);
    } catch (e) {
      toast({ title: "تعذر إعادة تشغيل البوابة", description: (e as Error).message, variant: "destructive" });
    } finally { setGwBusy(false); }
  }, [loadGateway]);

  // ── قيم التفاصيل (تفضيل رد التفاصيل على بيانات صف القايمة) ──
  const d = detail ?? {};
  const model = str(d.model) || selected?.model || "—";
  const provider = str(d.billing_provider) || "—";
  const ownerId = str(d.user_id) || selected?.userId || "—";
  const profileName = str(d.profile_name) || selected?.profileName || "—";
  const startedAt = num(d.started_at) ?? selected?.startedAt ?? 0;
  const lastActive = num(d.last_active) ?? selected?.lastActive ?? 0;
  const endedAt = num(d.ended_at) ?? selected?.endedAt ?? null;
  const messageCount = num(d.message_count) ?? selected?.messageCount ?? 0;
  const toolCallCount = num(d.tool_call_count) ?? selected?.toolCallCount ?? 0;
  const inputTokens = num(d.input_tokens) ?? selected?.inputTokens ?? 0;
  const outputTokens = num(d.output_tokens) ?? selected?.outputTokens ?? 0;
  const reasoningTokens = num(d.reasoning_tokens) ?? selected?.reasoningTokens ?? 0;
  const costUsd = num(d.estimated_cost_usd) ?? selected?.costUsd ?? 0;
  // W2-B: عدد مرات الضغط من تفاصيل هرمس لو موجودة (defensive — مش
  // كل صفوف هيرمس بترجّع compression_count) + الجلسة قابلة للضغط من
  // ٤ رسائل (نفس عتبة هيرمس في _compress_live)
  const compressionCount = num(d.compression_count) ?? selected?.compressionCount ?? null;
  const compressible = messageCount >= 4;
  const effort = (() => {
    const mc = d.model_config;
    if (!mc || typeof mc !== "object") return "";
    const rc = (mc as Obj).reasoning_config;
    if (!rc || typeof rc !== "object") return "";
    return str((rc as Obj).effort);
  })();

  return (
    <PageFrame
      title="جلساتي"
      icon="🗂"
      subtitle="جلسات هيرمس الحقيقية — بيانات مباشرة من Runtime"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {loading && !rows.length ? (
        <PageSkeleton rows={6} />
      ) : (
        <>
          {/* PARITY: تابات نظرة عامة/السجل + حالة البوابة */}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div role="group" aria-label="تاب الجلسات" className="flex rounded-full border border-sl-line bg-sl-bg p-1">
              {([["overview", "نظرة عامة"], ["list", "السجل"]] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTab(k)}
                  aria-pressed={tab === k}
                  className={cn(
                    "flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold transition-colors",
                    tab === k ? "sl-grad-bg text-white" : "text-sl-dim hover:text-sl-ink"
                  )}
                >
                  {k === "overview" ? <LayoutGrid className="h-4 w-4" aria-hidden="true" /> : <List className="h-4 w-4" aria-hidden="true" />}
                  {label}
                </button>
              ))}
            </div>
            <div className="ms-auto flex items-center gap-2 rounded-full border border-sl-line bg-sl-surface px-3 py-2 text-[11px] font-bold">
              <Power className={cn("h-4 w-4", gw?.running ? "text-emerald-300" : "text-amber-300")} aria-hidden="true" />
              <span className={gw?.running ? "text-emerald-300" : "text-amber-300"}>
                البوابة: {gw?.running ? `شغالة${gw?.state ? ` (${gw.state})` : ""}` : "مش شغالة"}
              </span>
              <button
                type="button"
                onClick={() => void restartGateway()}
                disabled={gwBusy}
                className="rounded-full bg-white/10 px-3 py-1 text-[11px] font-bold text-sl-ink hover:bg-white/20 disabled:opacity-50"
              >
                {gwBusy ? "..." : "إعادة تشغيل البوابة"}
              </button>
            </div>
          </div>


          {/* ملخص */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="إجمالي الجلسات" value={arNum(total)} hint="المطابقة للفلاتر الحالية" />
            <StatCard label="الجلسات النشطة" value={arNum(activeCount)} tone="good" hint="بين الصفوف المحمّلة" />
            <StatCard label="إجمالي الرسائل" value={arNum(totalMessages)} hint="بين الصفوف المحمّلة" />
            <StatCard label="إجمالي الأدوات" value={arNum(totalTools)} hint="استدعاءات أدوات حقيقية" />
          </div>

          {/* الجلسات */}
          <div className={tab === "list" ? "" : "hidden"}>
          <SectionCard
            title="الجلسات"
            desc="كل صف جلسة حقيقية من Runtime — دوس على أي جلسة للتفاصيل والأفعال"
            actions={
              <span className="text-[11px] font-semibold text-sl-dim">
                {arNum(visible.length)} من {arNum(total)} جلسة
              </span>
            }
          >
            {/* أدوات التحكم */}
            <div className="flex flex-col gap-2">
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="ابحث في الجلسات…"
                aria-label="ابحث في الجلسات"
                className="h-11 bg-sl-surface2"
              />
              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="تصفية الأرشفة"
                  className="flex min-w-0 flex-1 rounded-full border border-sl-line bg-sl-bg p-1"
                >
                  {(
                    [
                      ["include", "الكل"],
                      ["exclude", "النشطة"],
                      ["only", "المؤرشفة"],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setArchivedFilter(k)}
                      aria-pressed={archivedFilter === k}
                      className={cn(
                        "h-10 flex-1 rounded-full px-4 text-xs font-bold transition-colors",
                        archivedFilter === k ? "sl-grad-bg text-white" : "text-sl-dim hover:text-sl-ink"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <select
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  aria-label="فلتر المصدر"
                  className="h-11 shrink-0 rounded-2xl border border-sl-line bg-sl-surface px-3 text-xs font-bold text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
                >
                  <option value="">كل المصادر</option>
                  <option value="selena">سيلينا</option>
                  <option value="cron">مجدولة</option>
                  <option value="tui">طرفية</option>
                  <option value="tool">أداة</option>
                  <option value="common">مشتركة</option>
                </select>
              </div>
            </div>

            {/* PARITY: عمليات جماعية */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setSelIds(selIds.length === visible.length ? [] : visible.map((r) => r.id))} className="flex h-10 items-center gap-1.5 rounded-2xl border border-sl-line bg-sl-surface px-3 text-xs font-bold text-sl-ink hover:bg-white/10">
                <ListChecks className="h-4 w-4" aria-hidden="true" />
                {selIds.length === visible.length && visible.length > 0 ? `{'إلغاء التحديد'}` : `{'تحديد الكل'}`}
              </button>
              {selIds.length > 0 ? (
                <button type="button" onClick={() => void doBulkDelete()} disabled={bulkBusy === 'bulk'} className="flex h-10 items-center gap-1.5 rounded-2xl border border-red-400/30 bg-red-400/10 px-3 text-xs font-bold text-red-200 hover:bg-red-400/20 disabled:opacity-50">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  {`حذف المحدد (${selIds.length})`}
                </button>
              ) : null}
              <button type="button" onClick={() => void doDeleteEmpty()} disabled={bulkBusy === 'empty'} className="flex h-10 items-center gap-1.5 rounded-2xl border border-sl-line bg-sl-surface px-3 text-xs font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50">
                <Eraser className="h-4 w-4" aria-hidden="true" />
                {`تفريغ الفاضي`}
              </button>
              <button type="button" onClick={() => setPruneOpen(true)} disabled={bulkBusy === 'prune'} className="flex h-10 items-center gap-1.5 rounded-2xl border border-sl-line bg-sl-surface px-3 text-xs font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50">
                <Scissors className="h-4 w-4" aria-hidden="true" />
                {`تقليم القديم`}
              </button>
              <button type="button" onClick={() => fileRef.current?.click()} disabled={bulkBusy === 'import'} className="flex h-10 items-center gap-1.5 rounded-2xl border border-sl-line bg-sl-surface px-3 text-xs font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50">
                <Upload className="h-4 w-4" aria-hidden="true" />
                {`استيراد`}
              </button>
              <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFromFile(f); e.target.value = ""; }} />
            </div>

            {loading && rows.length ? (
              <div className="mt-3">
                <PageSkeleton rows={2} />
              </div>
            ) : null}

            {visible.length === 0 ? (
              <EmptyState
                text={qDeb.trim() ? `مفيش نتيجة للبحث «${qDeb.trim()}» — جرّب كلمة تانية.` : "لا توجد جلسات بعد"}
                icon="🗂"
              />
            ) : (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {visible.map((r) => (
                  <article
                    key={r.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`جلسة ${r.title} — ${r.isActive ? "نشطة" : r.archived ? "مؤرشفة" : "منتهية"} — ${arNum(r.messageCount)} رسالة`}
                    onClick={() => setSelected(r)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelected(r);
                      }
                    }}
                    className={cn(
                      "cursor-pointer rounded-2xl border bg-sl-surface2 p-4 text-start transition-colors focus-visible:outline-2 focus-visible:outline-violet-400",
                      r.isActive ? "border-emerald-400/30 hover:border-emerald-400/50" : "border-sl-line hover:border-violet-400/40"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="min-w-0 flex-1 truncate text-sm font-extrabold text-sl-ink">{r.title}</h3>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {r.pinned ? <Pin className="h-3 w-3 text-violet-300" aria-hidden="true" /> : null}
                        {r.isActive ? (
                          <span aria-hidden="true" className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                        ) : null}
                        <SessionStateBadge isActive={r.isActive} archived={r.archived} />
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span
                        dir="ltr"
                        className="inline-block max-w-full truncate rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-sl-dim"
                        title={r.model}
                      >
                        {r.model || "—"}
                      </span>
                      <span className="rounded-full bg-violet-400/10 px-2 py-0.5 text-[10px] font-bold text-violet-300">
                        {sourceLabel(r.source)}
                      </span>
                      {r.profileName && r.profileName !== "default" ? (
                        <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-bold text-sl-dim">
                          {r.profileName}
                        </span>
                      ) : null}
                      {r.compressionCount !== null && r.compressionCount > 0 ? (
                        <span
                          className="rounded-full bg-cyan-400/15 px-2 py-0.5 text-[10px] font-bold text-cyan-300"
                          title="سياق الجلسة اتضغط عند هيرمس (عدد مرات الضغط)"
                        >
                          مضغوط ×{arNum(r.compressionCount)}
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-sl-line/60 pt-2.5 text-[11px] text-sl-dim tabular-nums">
                      <span className="flex items-center gap-1">
                        <MessageSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
                        رسائل {arNum(r.messageCount)}
                      </span>
                      ·
                      <span className="flex items-center gap-1">
                        <Wrench className="h-3 w-3 shrink-0" aria-hidden="true" />
                        أدوات {arNum(r.toolCallCount)}
                      </span>
                      ·
                      <span>{formatTokens(r.inputTokens + r.outputTokens)} توكن</span>
                      ·
                      <span dir="ltr">${(r.costUsd || 0).toFixed(3)}</span>
                      ·
                      <span>آخر نشاط {arAgoTs(r.lastActive)}</span>
                    </div>
                  </article>
                ))}
              </div>
            )}

            {/* عرض المزيد */}
            {rows.length < total ? (
              <div className="mt-3 flex justify-center">
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore || loading}
                  className="flex h-11 items-center gap-2 rounded-full border border-sl-line px-5 text-xs font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300 disabled:opacity-50"
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      بيجيب أكتر…
                    </>
                  ) : (
                    "عرض المزيد"
                  )}
                </button>
              </div>
            ) : null}
          </SectionCard>
          </div>

          <p dir="ltr" className="mt-4 text-center font-mono text-[10px] text-sl-dim/70">
            GET dashboard /api/sessions
          </p>
        </>
      )}

      {/* ── كارت تفاصيل الجلسة (Sheet) ── */}
      <Sheet open={Boolean(selected)} onOpenChange={(o) => (o ? undefined : closeSheet())}>
        <SheetContent
          side="left"
          className="slim-scroll w-full overflow-y-auto border-sl-line bg-sl-bg p-0 sm:max-w-md"
        >
          <SheetHeader className="px-4 pt-4 pb-2">
            <SheetTitle className="flex items-start gap-2 text-base text-sl-ink">
              <MessagesSquare className="mt-0.5 h-5 w-5 shrink-0 text-violet-300" aria-hidden="true" />
              <span className="min-w-0 flex-1 break-words">{selected?.title ?? "جلسة"}</span>
              {selected ? <SessionStateBadge isActive={selected.isActive} archived={selected.archived} /> : null}
            </SheetTitle>
          </SheetHeader>

          <div className="flex flex-col gap-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {/* الميتاداتا */}
            <section className="rounded-2xl border border-sl-line bg-sl-surface p-4">
              <h3 className="mb-1 text-sm font-extrabold text-sl-ink">التفاصيل</h3>
              {detailLoading ? <PageSkeleton rows={4} /> : null}
              <DataRow label="الموديل" value={<span dir="ltr">{model}</span>} />
              <DataRow label="المزوّد" value={<span dir="ltr">{provider}</span>} />
              <DataRow label="التفكير" value={effort ? <span dir="ltr">{effort}</span> : "—"} />
              <DataRow label="المصدر" value={sourceLabel(selected?.source ?? "")} />
              <DataRow label="المالك" value={<span dir="ltr" className="text-[11px]">{ownerId}</span>} />
              <DataRow label="البروفايل" value={profileName} />
              <DataRow label="البدء" value={arDateTs(startedAt)} />
              <DataRow label="آخر نشاط" value={arAgoTs(lastActive) || arDateTs(lastActive)} />
              <DataRow
                label="الحالة"
                value={endedAt ? "منتهية" : selected?.isActive ? "نشطة" : "مفتوحة"}
              />
              {/* W2-B: بيان الضغط — بس لو هرمس رجّع compression_count فعليًا */}
              {compressionCount !== null ? (
                <DataRow
                  label="الضغط"
                  value={
                    compressionCount > 0 ? (
                      <span className="text-cyan-300">مضغوط ×{arNum(compressionCount)}</span>
                    ) : (
                      "مفيش ضغط بعد"
                    )
                  }
                />
              ) : null}
            </section>

            {/* الاستخدام */}
            <section className="rounded-2xl border border-sl-line bg-sl-surface p-4">
              <h3 className="mb-1 text-sm font-extrabold text-sl-ink">الاستخدام</h3>
              <p className="text-[11px] leading-6 text-sl-dim tabular-nums">
                رسائل {arNum(messageCount)} · أدوات {arNum(toolCallCount)}
                <br />
                دخول {formatTokens(inputTokens)} · خروج {formatTokens(outputTokens)} · تفكير{" "}
                {formatTokens(reasoningTokens)} توكن
                <br />
                التكلفة <span dir="ltr">${costUsd.toFixed(3)}</span>
              </p>
            </section>

            {/* آخر الرسائل */}
            <section className="rounded-2xl border border-sl-line bg-sl-surface p-4">
              <h3 className="mb-2 text-sm font-extrabold text-sl-ink">آخر الرسائل</h3>
              <div className="slim-scroll flex max-h-80 flex-col gap-2 overflow-y-auto">
                {msgsLoading ? (
                  <PageSkeleton rows={3} />
                ) : msgs.length === 0 ? (
                  <p className="text-xs text-sl-dim">مفيش رسائل تتعرض للجلسة دي.</p>
                ) : (
                  msgs.map((m, i) => (
                    <div
                      key={i}
                      className={cn(
                        "rounded-2xl px-3.5 py-2.5",
                        m.role === "user" ? "rounded-se-md bg-sl-userbubble text-sl-ink" : "rounded-ss-md bg-sl-surface2 text-sl-ink"
                      )}
                    >
                      <p className="mb-1 text-[10px] font-bold text-sl-dim">
                        {m.role === "user" ? "مستخدم" : "مساعد"}
                        {arAgoTs(m.ts) ? ` · ${arAgoTs(m.ts)}` : ""}
                      </p>
                      <p className="line-clamp-6 whitespace-pre-wrap break-words text-[13px] leading-6">
                        {stripBlocks(m.content)}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* الأفعال */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void openInChat()}
                disabled={Boolean(busy)}
                className="sl-grad-bg flex h-11 items-center gap-1.5 rounded-xl px-4 text-xs font-bold text-white transition-opacity disabled:opacity-50"
                aria-label="افتح الجلسة في الشات"
              >
                {busy === "open" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                )}
                افتح في الشات
              </button>

              <button
                type="button"
                onClick={() => {
                  setRenameValue(selected?.title ?? "");
                  setRenameOpen(true);
                }}
                disabled={Boolean(busy)}
                className="flex h-11 items-center gap-1.5 rounded-xl border border-violet-400/40 px-3.5 text-xs font-bold text-violet-200 transition-colors hover:bg-violet-400/10 disabled:opacity-50"
                aria-label="إعادة تسمية الجلسة"
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
                إعادة تسمية
              </button>

              <button
                type="button"
                onClick={() => { if (selected) exportSession(selected.id); }}
                className="flex h-11 items-center gap-1.5 rounded-xl border border-sl-line px-3.5 text-xs font-bold text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
                aria-label="تصدير الجلسة"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                تصدير
              </button>

              {/* W2-B: ضغط السياق يدويًا — session.compress عند هرمس */}
              <button
                type="button"
                onClick={() => void doCompress()}
                disabled={Boolean(busy) || !compressible}
                className="flex h-11 items-center gap-1.5 rounded-xl border border-sl-line px-3.5 text-xs font-bold text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink disabled:opacity-50"
                aria-label="ضغط سياق الجلسة"
                title={
                  compressible
                    ? "ضغط فوري لسياق الجلسة عند هيرمس — الملخص بيوفر توكنات والجلسة بتفضل بنفس المعرّف"
                    : "الجلسة لسه صغيرة — مفيش سياق يتضغط"
                }
              >
                {busy === "compress" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Shrink className="h-4 w-4" aria-hidden="true" />
                )}
                {busy === "compress" ? "بيضغط…" : "ضغط السياق"}
              </button>

              <button
                type="button"
                onClick={() => void toggleArchived()}
                disabled={Boolean(busy)}
                className="flex h-11 items-center gap-1.5 rounded-xl border border-sl-line px-3.5 text-xs font-bold text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink disabled:opacity-50"
                aria-label={selected?.archived ? "إلغاء الأرشفة" : "أرشفة الجلسة"}
              >
                {busy === "archive" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : selected?.archived ? (
                  <ArchiveRestore className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Archive className="h-4 w-4" aria-hidden="true" />
                )}
                {selected?.archived ? "إلغاء الأرشفة" : "أرشفة"}
              </button>

              <button
                type="button"
                onClick={() => void togglePinned()}
                disabled={Boolean(busy)}
                className="flex h-11 items-center gap-1.5 rounded-xl border border-sl-line px-3.5 text-xs font-bold text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink disabled:opacity-50"
                aria-label={selected?.pinned ? "إلغاء التثبيت" : "تثبيت الجلسة"}
              >
                {busy === "pin" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : selected?.pinned ? (
                  <PinOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Pin className="h-4 w-4" aria-hidden="true" />
                )}
                {selected?.pinned ? "إلغاء التثبيت" : "تثبيت"}
              </button>

              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    className="flex h-11 items-center gap-1.5 rounded-xl border border-red-300/40 px-3.5 text-xs font-bold text-red-200 transition-colors hover:bg-red-400/10 disabled:opacity-50"
                    aria-label="امسح الجلسة"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    حذف
                  </button>
                </AlertDialogTrigger>
                <AlertDialogContent className="rounded-2xl border-sl-line bg-sl-surface text-sl-ink sm:max-w-sm">
                  <AlertDialogHeader className="text-start">
                    <AlertDialogTitle className="text-base font-extrabold text-sl-ink">
                      تمسح جلسة «{selected?.title}» من هيرمس؟
                    </AlertDialogTitle>
                    <AlertDialogDescription className="text-xs leading-5 text-sl-dim">
                      الجلسة هتتمسح نهائيًا من Runtime. محادثاتك المحلية في سيلينا بتفضل موجودة (فك ارتباط بس).
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter className="gap-2">
                    <AlertDialogCancel className="h-11 rounded-xl border-sl-line bg-transparent text-xs font-bold text-sl-dim hover:bg-white/10 hover:text-sl-ink">
                      إلغاء
                    </AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => void doDelete()}
                      className="h-11 rounded-xl bg-red-500/80 text-xs font-bold text-white hover:bg-red-500"
                    >
                      أيوه، امسحها
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* ── إعادة تسمية (ديالوج صغير) ── */}
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="gap-3 rounded-2xl border-sl-line bg-sl-surface p-4 text-sl-ink sm:max-w-sm sm:p-5">
          <DialogHeader className="text-start">
            <DialogTitle className="flex items-center gap-2 text-base font-extrabold text-sl-ink">
              <Pencil className="h-5 w-5 text-violet-300" aria-hidden="true" />
              إعادة تسمية الجلسة
            </DialogTitle>
            <DialogDescription className="text-xs leading-5 text-sl-dim">
              الاسم الجديد بيتحفظ في هيرمس وبيتزامن مع محادثتك المحلية.
            </DialogDescription>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            maxLength={80}
            placeholder="الاسم الجديد…"
            aria-label="الاسم الجديد للجلسة"
            className="h-11 bg-sl-surface2"
            onKeyDown={(e) => {
              if (e.key === "Enter") void doRename();
            }}
          />
          <DialogFooter className="gap-2">
            <button
              type="button"
              onClick={() => setRenameOpen(false)}
              className="h-11 rounded-xl border border-sl-line px-4 text-xs font-bold text-sl-dim hover:bg-white/10 hover:text-sl-ink"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={() => void doRename()}
              disabled={Boolean(busy) || !renameValue.trim()}
              className="sl-grad-bg flex h-11 items-center gap-1.5 rounded-xl px-5 text-xs font-bold text-white disabled:opacity-50"
            >
              {busy === "rename" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              حفظ
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* PARITY: حوار التقليم */}
      <Dialog open={pruneOpen} onOpenChange={setPruneOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{`تقليم الجلسات القديمة`}</DialogTitle>
            <DialogDescription>{`امسح الجلسات الأقدم من عدد الأيام ده. الجلسات المفتوحة بتتخطى.`}</DialogDescription>
          </DialogHeader>
          <label className="flex items-center gap-2 text-sm font-bold text-sl-ink">
            {`العمر بالأيام`}
            <Input type="number" min={1} value={String(pruneDays)} onChange={(e) => setPruneDays(Math.max(1, Number(e.target.value) || 1))} className="h-10 w-24 bg-sl-surface2" />
          </label>
          <DialogFooter>
            <button type="button" onClick={() => void doPrune()} disabled={bulkBusy === "prune"} className="h-10 rounded-2xl bg-red-500/80 px-4 text-sm font-bold text-white hover:bg-red-500 disabled:opacity-50">
              {bulkBusy === "prune" ? `بيتمسح...` : `نفّذ التقليم`}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </PageFrame>
  );
}
