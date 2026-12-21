// ═══════════════════════════════════════════════════════════════════
// صفحة «طلبات الربط» 🔐 — Parity كامل مع PairingPage بتاعة هيرمس.
//
// كل الأفعال حقيقية عبر platform.call (أدمن — الباك-إند بيرفض غير
// الأدمن بـ 403 من نفسه):
//   GET  /api/pairing                     → {pending, approved}
//   POST /api/pairing/approve             {platform, request_id}
//   POST /api/pairing/revoke              {platform, user_id}
//   POST /api/pairing/clear-pending       → {ok, cleared}
//
// الرد الفعلي من الإنتاج (تم التحقق لايف): pending/approved فيهما
// platform/user_id/user_name/request_id/age_minutes.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useState } from "react";
import { ShieldCheck, UserCheck, Users, X, Trash2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  PageFrame, RefreshBtn, SectionCard, StatusBadge,
  PageSkeleton, EmptyState, ErrorBanner, PreviewNote,
  usePlatformData, usePlatformAction,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── الأشكال الحقيقية (نفس تعريف هيرمس api.ts) ────────────────────
interface PairingUser {
  platform: string;
  user_id: string;
  user_name?: string;
  request_id?: string;
  age_minutes?: number;
}
interface PairingResponse {
  pending: PairingUser[];
  approved: PairingUser[];
}

function fmtAge(m?: number): string {
  if (typeof m !== "number" || !Number.isFinite(m)) return "—";
  if (m < 1) return "الآن";
  if (m < 60) return `منذ ${m} دقيقة`;
  const h = Math.floor(m / 60);
  if (h < 24) return `منذ ${h} ساعة`;
  return `منذ ${Math.floor(h / 24)} يوم`;
}

export default function PairingPage() {
  const { data, loading, error, preview, refresh } =
    usePlatformData<PairingResponse>("dashboard", "/api/pairing", "GET");
  const { pending: pendingAction, error: actionError, notice, run } = usePlatformAction();

  const [confirmRevoke, setConfirmRevoke] = useState<PairingUser | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [approvingKey, setApprovingKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pendingUsers = data?.pending ?? [];
  const approvedUsers = data?.approved ?? [];

  async function handleApprove(user: PairingUser) {
    const key = `${user.platform}:${user.user_id}`;
    setApprovingKey(key);
    try {
      const res = await run({
        id: `approve-${key}`,
        path: "/api/pairing/approve",
        method: "POST",
        body: { platform: user.platform, request_id: user.request_id },
        successAr: `تمت الموافقة على «${user.user_name || user.user_id}»`,
      });
      if (res.ok) refresh();
    } finally {
      setApprovingKey(null);
    }
  }

  async function handleRevoke(user: PairingUser) {
    setBusy(true);
    try {
      const res = await run({
        id: `revoke-${user.platform}:${user.user_id}`,
        path: "/api/pairing/revoke",
        method: "POST",
        body: { platform: user.platform, user_id: user.user_id },
        successAr: `تم إلغاء وصول «${user.user_name || user.user_id}»`,
      });
      if (res.ok) refresh();
    } finally {
      setBusy(false);
      setConfirmRevoke(null);
    }
  }

  async function handleClearPending() {
    setBusy(true);
    try {
      const res = await run({
        id: "clear-pending",
        path: "/api/pairing/clear-pending",
        method: "POST",
        successAr: "تم مسح الطلبات المعلّقة",
      });
        if (res.ok) {
          const cleared = (res.data as { cleared?: number } | undefined)?.cleared;
          if (typeof cleared === "number") toast({ title: `تم مسح ${cleared} طلب معلّق` });
          refresh();
        }
    } finally {
      setBusy(false);
      setConfirmClear(false);
    }
  }

  return (
    <PageFrame
      title="طلبات الربط"
      icon="🔐"
      subtitle="الموافقة على ربط حسابات المراسلة (واتساب/تيليجرام) بحسابات سيلينا — نفس إدارة هيرمس"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />

      {loading ? <PageSkeleton rows={4} /> : null}

      {!loading && error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {!loading && !error ? (
        <>
          {/* حالة الفعل */}
          {actionError ? <ErrorBanner error={actionError} /> : null}
          {notice ? (
            <p className="mb-3 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm font-semibold text-emerald-300">
              {notice}
            </p>
          ) : null}

          {/* ─── الطلبات المعلّقة ─── */}
          <SectionCard
            title={`الطلبات المعلّقة (${pendingUsers.length.toLocaleString("ar-EG")})`}
            desc="طلبات ربط جديدة من مستخدمين على القنوات — الموافقة بتمنحهم الوصول لحسابهم"
            actions={
              pendingUsers.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  disabled={busy || pendingAction === "clear-pending"}
                  className="flex items-center gap-1.5 rounded-full border border-red-300/40 px-3 py-1.5 text-xs font-bold text-red-300 transition-colors hover:bg-red-400/10 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  مسح الكل
                </button>
              ) : null
            }
          >
            {pendingUsers.length === 0 ? (
              <EmptyState text="مفيش طلبات ربط معلّقة دلوقتي" icon="✅" />
            ) : (
              <div className="flex flex-col gap-3">
                {pendingUsers.map((u) => {
                  const key = `${u.platform}:${u.user_id}`;
                  const approving = approvingKey === key;
                  return (
                    <div
                      key={key}
                      className="flex items-start gap-3 rounded-2xl border border-sl-line bg-black/20 p-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          <StatusBadge status={u.platform} />
                          <span className="truncate text-sm font-bold text-sl-ink">
                            {u.user_name || u.user_id}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-sl-dim">
                          <span dir="ltr" className="truncate font-mono">{u.user_id}</span>
                          <span>{fmtAge(u.age_minutes)}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleApprove(u)}
                        disabled={approving || !u.request_id}
                        title={u.request_id ? "الموافقة على الربط" : "الطلب ناقص request_id"}
                        className="flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-400/15 px-4 py-2 text-xs font-bold text-emerald-300 transition-colors hover:bg-emerald-400/25 disabled:opacity-50"
                      >
                        <UserCheck className="h-4 w-4" aria-hidden="true" />
                        {approving ? "جاري..." : "موافقة"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>

          {/* ─── المستخدمون المصرّح لهم ─── */}
          <SectionCard
            title={`المستخدمون المصرّح لهم (${approvedUsers.length.toLocaleString("ar-EG")})`}
            desc="حسابات مرتبطة ومصرّح ليها بالوصول — الإلغاء بيفصل الحساب نهائيًا"
          >
            {approvedUsers.length === 0 ? (
              <EmptyState text="مفيش مستخدمين مصرّح لهم بعد" icon="👥" />
            ) : (
              <div className="flex flex-col gap-3">
                {approvedUsers.map((u) => {
                  const key = `${u.platform}:${u.user_id}`;
                  return (
                    <div
                      key={key}
                      className="flex items-start gap-3 rounded-2xl border border-sl-line bg-black/20 p-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          <StatusBadge status={u.platform} />
                          <span dir="ltr" className="truncate font-mono text-sm font-bold text-sl-ink">
                            {u.user_id}
                          </span>
                        </div>
                        {u.user_name ? (
                          <p className="truncate text-[11px] text-sl-dim">{u.user_name}</p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => setConfirmRevoke(u)}
                        aria-label={`إلغاء وصول ${u.user_name || u.user_id}`}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-red-300 transition-colors hover:bg-red-400/10"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>

          <p className="mt-4 flex items-center gap-2 text-[11px] leading-5 text-sl-dim">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            المصدر: هرمس <span dir="ltr" className="font-mono">GET/POST /api/pairing</span> — الإدارة الكاملة للربط بمصدر واحد حقيقي.
          </p>
        </>
      ) : null}

      {/* ─── تأكيد إلغاء الوصول ─── */}
      {confirmRevoke ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-sl-line bg-sl-surface p-5">
            <h3 className="text-base font-extrabold text-sl-ink">إلغاء الوصول</h3>
            <p className="mt-2 text-sm leading-6 text-sl-dim">
              «{confirmRevoke.user_name || confirmRevoke.user_id}» هيخسر الوصول للحساب.
              الفعل ده <span className="font-bold text-red-300">مش بيرجع</span>.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRevoke(null)}
                className="rounded-full border border-sl-line px-4 py-2 text-xs font-bold text-sl-dim hover:bg-white/5"
              >
                رجوع
              </button>
              <button
                type="button"
                onClick={() => void handleRevoke(confirmRevoke)}
                disabled={busy}
                className="rounded-full bg-red-400/20 px-4 py-2 text-xs font-bold text-red-300 hover:bg-red-400/30 disabled:opacity-50"
              >
                {busy ? "جاري..." : "إلغاء الوصول"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ─── تأكيد مسح المعلّق ─── */}
      {confirmClear ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-sl-line bg-sl-surface p-5">
            <h3 className="flex items-center gap-2 text-base font-extrabold text-sl-ink">
              <Users className="h-4 w-4" aria-hidden="true" />
              مسح كل الطلبات المعلّقة؟
            </h3>
            <p className="mt-2 text-sm leading-6 text-sl-dim">
              كل طلبات الربط المعلّقة ({pendingUsers.length}) هيتمسحوا.
              المستخدمين هيقدروا يطلبو ربط جديد بعدها.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="rounded-full border border-sl-line px-4 py-2 text-xs font-bold text-sl-dim hover:bg-white/5"
              >
                رجوع
              </button>
              <button
                type="button"
                onClick={() => void handleClearPending()}
                disabled={busy}
                className={cn(
                  "rounded-full bg-amber-400/20 px-4 py-2 text-xs font-bold text-amber-300",
                  "hover:bg-amber-400/30 disabled:opacity-50"
                )}
              >
                {busy ? "جاري..." : "امسح المعلّق"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </PageFrame>
  );
}
