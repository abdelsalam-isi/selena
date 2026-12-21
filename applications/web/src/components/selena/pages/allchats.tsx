// ═══════════════════════════════════════════════════════════════════
// كل الشاتات (💬) — سجل كل جلسات المحادثة على المنصة. بيانات حقيقية
// من GET dashboard /api/sessions عبر platform.call. جدول قابل للبحث
// (فلترة على العميل): العنوان/المستخدم/الموديل/آخر تحديث/عدد
// الرسائل + شارات الحالة. V36: مفيش بيانات وهمية — الفشل/المعاينة
// = حالة خطأ/فراغ صادقة (ErrorBanner + EmptyState). ممنوع دمج حقول
// ديمو جوه صفوف حقيقية: الحقل الناقص = قيمة محايدة صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  StatCard,
  SectionCard,
  StatusBadge,
  PageSkeleton,
  ErrorBanner,
  PreviewNote,
  EmptyState,
  usePlatformData,
} from "./page-kit";

// ─── الأنواع ─────────────────────────────────────────────────────
type ChatStatus = "active" | "done" | "paused";
interface ChatRow {
  id: string;
  title: string;
  user: string;
  model: string;
  updatedAt: string;
  messages: number;
  status: ChatStatus;
}
interface ChatsPayload {
  sessions: ChatRow[];
}

const STATUS_AR: Record<string, string> = {
  active: "نشطة",
  done: "مكتملة",
  paused: "مؤرشفة",
};

// ─── أدوات تنسيق عربية ───────────────────────────────────────────
const arNum = (n: number): string => Math.round(n).toLocaleString("ar-EG");
const rtf = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });

function arAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const min = Math.round((Date.now() - t) / 60_000);
  if (min < 1) return "الآن";
  if (min < 60) return rtf.format(-min, "minute");
  const hr = Math.round(min / 60);
  if (hr < 24) return rtf.format(-hr, "hour");
  return rtf.format(-Math.round(hr / 24), "day");
}

// ─── طبقة تطبيع دفاعية ───────────────────────────────────────────
type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null;

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}
function pickNum(objs: (Obj | null | undefined)[], keys: string[], fb: number): number {
  for (const o of objs) {
    if (!o) continue;
    for (const k of keys) {
      const n = num(o[k]);
      if (n !== null) return n;
    }
  }
  return fb;
}
function pickStr(objs: (Obj | null | undefined)[], keys: string[]): string | null {
  for (const o of objs) {
    if (!o) continue;
    for (const k of keys) {
      const v = o[k];
      if (typeof v === "string" && v.trim() !== "") return v;
      if (typeof v === "number" && Number.isFinite(v)) return String(v);
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const nested = pickStr([v as Obj], ["displayName", "name", "username", "email", "title"]);
        if (nested) return nested;
      }
    }
  }
  return null;
}
function pickArr(objs: (Obj | null | undefined)[], keys: string[]): Obj[] {
  for (const o of objs) {
    if (!o) continue;
    for (const k of keys) {
      const v = o[k];
      if (Array.isArray(v) && v.length > 0) {
        return v.filter((x) => x !== null && typeof x === "object") as Obj[];
      }
    }
  }
  return [];
}

function normChatStatus(v: string | null, updatedIso: string, fb: ChatStatus): ChatStatus {
  if (v) {
    const s = v.toLowerCase();
    if (s.includes("active") || s.includes("live") || s.includes("running") || s.includes("open")) return "active";
    if (s.includes("pause") || s.includes("park") || s.includes("archive") || s.includes("idle")) return "paused";
    if (s.includes("done") || s.includes("complete") || s.includes("finish") || s.includes("close")) return "done";
  }
  const t = new Date(updatedIso).getTime();
  if (Number.isFinite(t)) {
    const age = Date.now() - t;
    if (age < 15 * 60_000) return "active";
    if (age > 48 * 3_600_000) return "paused";
    return "done";
  }
  return fb;
}

function normalizeChats(raw: unknown): ChatsPayload {
  // V36: مفيش fallback وهمي — أي رد غريب = فراغ صادق
  if (!raw || typeof raw !== "object") return { sessions: [] };
  const o: Obj = Array.isArray(raw) ? { sessions: raw } : (raw as Obj);
  const scopes = [o, asObj(o.data), asObj(o.result)];

  const rowsRaw = pickArr(scopes, ["sessions", "rows", "items", "chats", "list", "conversations", "data"]);
  // V35 §34 — ممنوع دمج حقول DEMO جوه صفوف حقيقية: الحقل الناقص = قيمة محايدة صادقة
  const sessions: ChatRow[] = rowsRaw.length
    ? rowsRaw.slice(0, 60).map((r, i) => {
        const updatedAt =
          pickStr([r], ["updatedAt", "updated", "lastMessageAt", "lastActivity", "modifiedAt", "timestamp"]) ?? "";
        const statusStr = pickStr([r], ["status", "state", "sessionStatus"]);
        return {
          id: pickStr([r], ["id", "sessionId", "_id", "uuid"]) ?? `row-${i + 1}`,
          title: pickStr([r], ["title", "name", "label", "topic"]) ?? "جلسة بدون عنوان",
          user: pickStr([r], ["user", "userName", "displayName", "owner", "account", "email"]) ?? "غير معروف",
          model: pickStr([r], ["model", "modelName", "currentModel", "engine"]) ?? "—",
          updatedAt,
          messages: pickNum([r], ["messages", "messageCount", "messagesCount", "count", "turns", "message_count"], 0),
          status: normChatStatus(statusStr, updatedAt, "paused"),
        };
      })
    : [];

  return { sessions };
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function AllChatsPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<ChatsPayload>(
    "dashboard",
    "/api/sessions",
    "GET"
  );
  const [q, setQ] = useState("");
  // V36: داتا حقيقية بس — null = فراغ صادق (مفيش ?? DEMO)
  const view = useMemo(() => normalizeChats(data), [data]);

  const rows = view.sessions;
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((r) =>
      [r.title, r.user, r.model, STATUS_AR[r.status] ?? r.status].some((f) => f.toLowerCase().includes(needle))
    );
  }, [rows, q]);

  const total = rows.length;
  const activeCount = rows.filter((r) => r.status === "active").length;
  const totalMessages = rows.reduce((a, r) => a + r.messages, 0);
  const avgMessages = total > 0 ? Math.round(totalMessages / total) : 0;

  return (
    <PageFrame
      title="كل الشاتات"
      icon="💬"
      subtitle="كل جلسات المحادثة على المنصة — ابحث بالعنوان أو المستخدم أو الموديل"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : (
        <>
          {/* ملخص */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="إجمالي الشاتات" value={arNum(total)} hint="كل الجلسات المعروضة" />
            <StatCard label="نشطة الآن" value={arNum(activeCount)} tone="good" hint="بيتحدثوا حاليًا" />
            <StatCard label="إجمالي الرسائل" value={arNum(totalMessages)} hint="في الشاتات دي" />
            <StatCard label="متوسط الرسائل للشات" value={arNum(avgMessages)} hint="رسالة لكل جلسة" />
          </div>

          {/* السجل + البحث */}
          <SectionCard title="سجل المحادثات">
            <div className="relative">
              <Search
                className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim"
                aria-hidden="true"
              />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="ابحث بالعنوان أو المستخدم أو الموديل…"
                aria-label="البحث في كل الشاتات"
                className="h-11 w-full rounded-2xl border border-sl-line bg-sl-surface ps-10 pe-4 text-sm text-sl-ink outline-none transition-colors placeholder:text-sl-dim focus-visible:border-violet-400/50 focus-visible:ring-2 focus-visible:ring-violet-400/20"
              />
            </div>
            <p className="mb-2 mt-3 text-[11px] text-sl-dim">
              {q.trim()
                ? `${arNum(filtered.length)} نتيجة من ${arNum(total)}`
                : `${arNum(total)} شات معروض`}
            </p>

            {filtered.length === 0 ? (
              <EmptyState
                text={q.trim() ? `مفيش نتائج لـ «${q.trim()}» — جرّب كلمة تانية.` : "مفيش شاتات تُعرض حاليًا."}
                icon="💬"
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-right text-sm" aria-label="جدول كل الشاتات">
                  <thead>
                    <tr className="border-b border-sl-line">
                      <th scope="col" className="py-2 pe-2 text-start text-[11px] font-bold text-sl-dim">العنوان</th>
                      <th scope="col" className="px-2 py-2 text-start text-[11px] font-bold text-sl-dim">المستخدم</th>
                      <th scope="col" className="px-2 py-2 text-start text-[11px] font-bold text-sl-dim">الموديل</th>
                      <th scope="col" className="px-2 py-2 text-start text-[11px] font-bold text-sl-dim">آخر تحديث</th>
                      <th scope="col" className="px-2 py-2 text-start text-[11px] font-bold text-sl-dim">الرسائل</th>
                      <th scope="col" className="py-2 ps-2 text-start text-[11px] font-bold text-sl-dim">الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((r) => (
                      <tr key={r.id} className="border-b border-sl-line/60 last:border-0 hover:bg-white/[0.03]">
                        <td className="max-w-[220px] truncate py-3 pe-2 font-bold text-sl-ink">{r.title}</td>
                        <td className="px-2 py-3 text-sl-ink">{r.user}</td>
                        <td className="px-2 py-3">
                          <span
                            dir="ltr"
                            className="inline-block rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-sl-dim"
                          >
                            {r.model}
                          </span>
                        </td>
                        <td className="px-2 py-3 text-xs text-sl-dim">{arAgo(r.updatedAt) || "—"}</td>
                        <td className="px-2 py-3 font-bold text-sl-ink tabular-nums">{arNum(r.messages)}</td>
                        <td className="py-3 ps-2">
                          <span
                            title={STATUS_AR[r.status] ?? r.status}
                            className="inline-flex"
                          >
                            <StatusBadge status={r.status} />
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          <p dir="ltr" className="mt-4 text-center font-mono text-[10px] text-sl-dim/70">
            GET dashboard /api/sessions
          </p>
        </>
      )}
    </PageFrame>
  );
}
