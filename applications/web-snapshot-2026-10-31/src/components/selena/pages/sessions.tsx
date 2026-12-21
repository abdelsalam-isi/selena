// ═══════════════════════════════════════════════════════════════════
// الجلسات (🗂) — مراقب الجلسات. بيانات حقيقية من
// GET dashboard /api/sessions عبر platform.call (نفس endpoint
// «كل الشاتات» لكن بعرض مراقبة حية). شبكة كروت جلسات بشارات
// نشط/ساكن + المدة + شارة البروفايل + الموديل وعدد الرسائل.
// V36: مفيش بيانات وهمية — الفشل/المعاينة = حالة خطأ/فراغ صادقة.
// ممنوع دمج حقول ديمو جوه صفوف حقيقية: الحقل الناقص = قيمة محايدة صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState } from "react";
import { MessageSquare, Timer, User } from "lucide-react";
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
  PageLinkBtn,
  usePlatformData,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── الأنواع ─────────────────────────────────────────────────────
type SessionStatus = "active" | "idle";
interface SessionCard {
  id: string;
  title: string;
  user: string;
  profile: string;
  model: string;
  startedAt: string;
  durationMin: number;
  messages: number;
  status: SessionStatus;
}
interface SessionsPayload {
  sessions: SessionCard[];
}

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

function arDuration(min: number): string {
  if (min < 60) return `${arNum(min)} دقيقة`;
  const h = min / 60;
  if (h < 10) return `${Number(h.toFixed(1)).toLocaleString("ar-EG")} ساعة`;
  return `${arNum(Math.round(h))} ساعة`;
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

function normStatus(v: string | null, updatedIso: string, fb: SessionStatus): SessionStatus {
  if (v) {
    const s = v.toLowerCase();
    if (s.includes("active") || s.includes("live") || s.includes("running") || s.includes("open")) return "active";
    if (s.includes("idle") || s.includes("park") || s.includes("pause") || s.includes("close") || s.includes("done") || s.includes("archive")) {
      return "idle";
    }
  }
  const t = new Date(updatedIso).getTime();
  if (Number.isFinite(t)) return Date.now() - t < 30 * 60_000 ? "active" : "idle";
  return fb;
}

// T2-BUILD-SESSIONS — هرمس بيرجع timestamps كـ epoch seconds (float)،
// مش ISO — القيمة الرقمية بتتحول ISO عشان arAgo/arDuration يشتغلوا.
function toIso(v: string): string {
  if (Number.isFinite(new Date(v).getTime())) return v;
  const f = Number(v);
  if (Number.isFinite(f) && f > 1_000_000_000 && f < 10_000_000_000) {
    return new Date(f * 1000).toISOString();
  }
  return v;
}

function normalizeSessions(raw: unknown): SessionsPayload {
  // V36: مفيش fallback وهمي — أي رد غريب = فراغ صادق
  if (!raw || typeof raw !== "object") return { sessions: [] };
  const o: Obj = Array.isArray(raw) ? { sessions: raw } : (raw as Obj);
  const scopes = [o, asObj(o.data), asObj(o.result)];

  const rowsRaw = pickArr(scopes, ["sessions", "rows", "items", "chats", "list", "conversations", "data"]);
  // V35 §34 — ممنوع دمج حقول DEMO جوه صفوف حقيقية: الحقل الناقص = قيمة محايدة صادقة
  const sessions: SessionCard[] = rowsRaw.length
    ? rowsRaw.slice(0, 40).map((r, i) => {
        const updatedAt =
          toIso(
            pickStr([r], ["updatedAt", "updated", "lastMessageAt", "lastActivity", "modifiedAt", "timestamp", "last_active", "last_activity_at"]) ?? ""
          );
        const startedAt =
          toIso(
            pickStr([r], ["startedAt", "started", "createdAt", "created", "openedAt", "started_at"]) ?? ""
          ) || updatedAt;
        const durationKeys = pickNum(
          [r],
          ["durationMin", "durationMinutes", "duration", "minutes", "elapsedMin"],
          0
        );
        let durationMin = durationKeys;
        if (durationMin <= 0) {
          const st = new Date(startedAt).getTime();
          const up = new Date(updatedAt).getTime();
          if (Number.isFinite(st) && Number.isFinite(up) && up > st) {
            durationMin = Math.max(1, Math.round((up - st) / 60_000));
          } else {
            durationMin = 0;
          }
        }
        const statusStr = pickStr([r], ["status", "state", "sessionStatus"]);
        // T2-BUILD-SESSIONS — هرمس بيرجع is_active (bool/0|1) بدل status
        const hermesActive = r["is_active"];
        const effectiveStatus =
          hermesActive === true || hermesActive === 1 || hermesActive === "1" || hermesActive === "true"
            ? "active"
            : statusStr;
        return {
          id: pickStr([r], ["id", "sessionId", "_id", "uuid"]) ?? `row-${i + 1}`,
          title: pickStr([r], ["title", "name", "label", "topic"]) ?? "جلسة بدون عنوان",
          user: pickStr([r], ["user", "userName", "displayName", "owner", "account", "email", "user_id"]) ?? "غير معروف",
          profile: pickStr([r], ["profile", "profileName", "profile_name", "persona", "agent"]) ?? "—",
          model: pickStr([r], ["model", "modelName", "currentModel", "engine"]) ?? "—",
          startedAt,
          durationMin,
          messages: pickNum(
            [r],
            ["messages", "messageCount", "messagesCount", "count", "turns", "message_count"],
            0
          ),
          status: normStatus(effectiveStatus, updatedAt, "idle"),
        };
      })
    : [];

  return { sessions };
}

// ─── الصفحة ───────────────────────────────────────────────────────
type Filter = "all" | "active" | "idle";

export default function SessionsPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<SessionsPayload>(
    "dashboard",
    "/api/sessions",
    "GET"
  );
  const [filter, setFilter] = useState<Filter>("all");
  // V36: داتا حقيقية بس — null = فراغ صادق (مفيش ?? DEMO)
  const view = useMemo(() => normalizeSessions(data), [data]);

  const rows = view.sessions;
  const shown = useMemo(
    () => (filter === "all" ? rows : rows.filter((s) => s.status === filter)),
    [rows, filter]
  );

  const activeCount = rows.filter((s) => s.status === "active").length;
  const idleCount = rows.length - activeCount;
  const totalMessages = rows.reduce((a, s) => a + s.messages, 0);
  const avgDuration = rows.length > 0 ? Math.round(rows.reduce((a, s) => a + s.durationMin, 0) / rows.length) : 0;

  return (
    <PageFrame
      title="الجلسات"
      icon="🗂"
      subtitle="مراقب الجلسات — النشطة والساكنة بالمدة والبروفايل والموديل"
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
            <StatCard label="نشطة الآن" value={arNum(activeCount)} tone="good" hint="بيتحدثوا حاليًا" />
            <StatCard label="ساكنة" value={arNum(idleCount)} hint="منذ آخر نشاط" />
            <StatCard label="إجمالي الرسائل" value={arNum(totalMessages)} hint="في الجلسات المعروضة" />
            <StatCard label="متوسط مدة الجلسة" value={`${arNum(avgDuration)} دقيقة`} hint="على كل الجلسات" />
          </div>

          {/* مراقب الجلسات */}
          <SectionCard
            title="مراقب الجلسات"
            actions={
              <span className="text-[11px] font-semibold text-sl-dim">
                {arNum(shown.length)} من {arNum(rows.length)} جلسة
              </span>
            }
          >
            <div
              role="group"
              aria-label="تصفية الجلسات"
              className="flex rounded-full border border-sl-line bg-sl-bg p-1"
            >
              {(
                [
                  ["all", "الكل"],
                  ["active", "النشطة"],
                  ["idle", "الساكنة"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFilter(k)}
                  aria-pressed={filter === k}
                  className={cn(
                    "h-10 flex-1 rounded-full px-4 text-xs font-bold transition-colors",
                    filter === k ? "sl-grad-bg text-white" : "text-sl-dim hover:text-sl-ink"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {shown.length === 0 ? (
              <EmptyState
                text={filter === "active" ? "مفيش جلسات نشطة حاليًا." : filter === "idle" ? "مفيش جلسات ساكنة — كله شغّال!" : "مفيش جلسات تُعرض حاليًا."}
                icon="🗂"
              />
            ) : (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {shown.map((s) => (
                  <article
                    key={s.id}
                    aria-label={`جلسة ${s.title} — ${s.user} — ${s.status === "active" ? "نشطة" : "ساكنة"} — ${arDuration(s.durationMin)}`}
                    className={cn(
                      "rounded-2xl border bg-sl-surface2 p-4 transition-colors",
                      s.status === "active" ? "border-emerald-400/30" : "border-sl-line"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="min-w-0 flex-1 truncate text-sm font-extrabold text-sl-ink">{s.title}</h3>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {s.status === "active" ? (
                          <span aria-hidden="true" className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                        ) : null}
                        <StatusBadge status={s.status} />
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-violet-400/10 px-2 py-0.5 text-[10px] font-bold text-violet-300">
                        {s.profile}
                      </span>
                      <span
                        dir="ltr"
                        className="inline-block rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-sl-dim"
                      >
                        {s.model}
                      </span>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-sl-line/60 pt-2.5 text-[11px] text-sl-dim">
                      <span className="flex min-w-0 items-center gap-1">
                        <User className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{s.user}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 tabular-nums" title="مدة الجلسة">
                        <Timer className="h-3 w-3" aria-hidden="true" />
                        {arDuration(s.durationMin)}
                      </span>
                      <span className="flex shrink-0 items-center gap-1 tabular-nums" title="عدد الرسائل">
                        <MessageSquare className="h-3 w-3" aria-hidden="true" />
                        {arNum(s.messages)}
                      </span>
                    </div>
                    {arAgo(s.startedAt) ? (
                      <p className="mt-1.5 text-[10px] text-sl-dim">بدأت {arAgo(s.startedAt)}</p>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
          </SectionCard>

          {/* تنقّل سريع */}
          <div className="mt-4 flex flex-wrap gap-2">
            <PageLinkBtn pageId="allchats" label="عرض كل الشاتات" />
            <PageLinkBtn pageId="overview" label="نظرة عامة" />
          </div>

          <p dir="ltr" className="mt-4 text-center font-mono text-[10px] text-sl-dim/70">
            GET dashboard /api/sessions
          </p>
        </>
      )}
    </PageFrame>
  );
}
