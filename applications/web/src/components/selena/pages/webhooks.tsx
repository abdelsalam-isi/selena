// ═══════════════════════════════════════════════════════════════════
// صفحة الويب هوكس (🪝) — HERMES-FIRST (P0-6):
// القراءة كانت حقيقية (GET /api/webhooks) بس الشكل غلط والأزرار
// كلها معطّلة «بصدق». دلوقتي بتعرض شكل هرمس الحقيقي
// (WebhooksResponse: enabled + base_url + subscriptions[]) مع
// CRUD فعلي: إنشاء (POST /api/webhooks — والسر بيتعرض مرة واحدة) ·
// تفعيل/إيقاف (PUT /api/webhooks/:name/enabled) · حذف (DELETE) ·
// تفعيل منصة الويب هوكس نفسها (POST /api/webhooks/enable).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState } from "react";
import { Webhook, Plus, Trash2, Zap, Copy, Loader2, ShieldCheck, Send } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  PreviewNote,
  EmptyState,
  PageSkeleton,
  ErrorBanner,
  usePlatformData,
  usePlatformAction,
} from "./page-kit";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ─── شكل هرمس الحقيقي (WebhookRoute / WebhooksResponse) ───────────
interface WebhookRoute {
  name: string;
  description?: string;
  events?: string[];
  deliver?: string;
  deliver_only?: boolean;
  prompt?: string;
  skills?: string[];
  created_at?: string | null;
  url?: string;
  secret_set?: boolean;
  enabled?: boolean;
}

interface WebhooksPayload {
  enabled?: boolean;
  base_url?: string;
  subscriptions?: unknown;
  [k: string]: unknown;
}

// ─── أدوات مساعدة ─────────────────────────────────────────────────
function relTimeAr(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const diffSec = Math.round((t - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 2592000) return rtf.format(Math.round(diffSec / 86400), "day");
  return rtf.format(Math.round(diffSec / 2592000), "month");
}

/** تقنيع الرابط: البروتوكول + بداية الهوست + •••• + أول المسار */
function maskUrl(u: string): string {
  try {
    const p = new URL(u);
    const host = p.host;
    const maskedHost = host.length > 14 ? `${host.slice(0, 8)}••••${host.slice(-4)}` : host;
    const path = p.pathname;
    const maskedPath = path.length > 12 ? `${path.slice(0, 6)}••••` : path;
    return `${p.protocol}//${maskedHost}${maskedPath}`;
  } catch {
    return u.length > 20 ? `${u.slice(0, 16)}••••` : u;
  }
}

// ─── نموذج إنشاء ويب هوك ───────────────────────────────────────────
function CreateHookForm({
  onCreate,
  pending,
}: {
  onCreate: (v: { name: string; description: string; prompt: string; deliver: string; events: string }) => void;
  pending: boolean;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [prompt, setPrompt] = useState("");
  const [deliver, setDeliver] = useState("log");
  const [events, setEvents] = useState("cron.job.finished");

  const valid = /^[a-z0-9_-]{2,40}$/i.test(name.trim());

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        onCreate({
          name: name.trim(),
          description: description.trim(),
          prompt: prompt.trim(),
          deliver: deliver.trim() || "log",
          events: events.trim(),
        });
      }}
      className="flex flex-col gap-3"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-sl-dim">اسم الاشتراك (لاتيني — بيتستخدم في الرابط)</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            dir="ltr"
            required
            maxLength={40}
            placeholder="gold-alert"
            className={cn(
              "rounded-xl border bg-black/30 px-3 py-2.5 font-mono text-sm text-sl-ink outline-none focus:border-violet-400/50",
              name && !valid ? "border-red-400/50" : "border-sl-line",
            )}
          />
          {name && !valid ? <span className="text-[10px] text-red-300">حروف لاتينية وأرقام وشرطات بس</span> : null}
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-sl-dim">وصل التسليم (deliver)</span>
          <select
            value={deliver}
            onChange={(e) => setDeliver(e.target.value)}
            className="rounded-xl border border-sl-line bg-black/30 px-3 py-2.5 text-sm text-sl-ink outline-none focus:border-violet-400/50"
          >
            <option value="log" className="bg-sl-surface">log — اللوج بس</option>
            <option value="telegram" className="bg-sl-surface">telegram — بوت تليجرام</option>
            <option value="whatsapp" className="bg-sl-surface">whatsapp — واتساب</option>
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-sl-dim">الأحداث (مفصولة بفواصل)</span>
        <input
          value={events}
          onChange={(e) => setEvents(e.target.value)}
          dir="ltr"
          maxLength={200}
          placeholder="cron.job.finished, session.ended"
          className="rounded-xl border border-sl-line bg-black/30 px-3 py-2.5 font-mono text-sm text-sl-ink outline-none focus:border-violet-400/50"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-sl-dim">الوصف (اختياري)</span>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={200}
          placeholder="تنبيهات الذهب"
          className="rounded-xl border border-sl-line bg-black/30 px-3 py-2.5 text-sm text-sl-ink outline-none focus:border-violet-400/50"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-sl-dim">برومبت المعالجة (اختياري — الوكيل بيتعامل مع الحدث)</span>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder="لخّص نتيجة المهمة وابعتها مختصرة"
          className="resize-y rounded-xl border border-sl-line bg-black/30 px-3 py-2.5 text-sm leading-6 text-sl-ink outline-none focus:border-violet-400/50"
        />
      </label>
      <div className="flex items-center justify-end">
        <Button type="submit" disabled={pending || !valid} className="gap-2">
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
          إنشاء الويب هوك في هرمس
        </Button>
      </div>
    </form>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function WebhooksPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<WebhooksPayload>(
    "dashboard",
    "/api/webhooks",
    "GET"
  );
  const { pending, error: actionError, notice, run, setError: setActionError, setNotice } = usePlatformAction();
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  /** السر اللي هرمس بيرجعه مرة واحدة عند الإنشاء */
  const [oneTimeSecret, setOneTimeSecret] = useState<{ name: string; url?: string; secret?: string } | null>(null);

  // تحصين: الرد لازم يحوي مصفوفة اشتراكات هرمس حقيقية
  const hooks = useMemo(() => {
    if (!data || typeof data !== "object") return [];
    const raw = (data as WebhooksPayload).subscriptions;
    if (!Array.isArray(raw)) return [];
    return (raw as unknown[])
      .filter((h): h is WebhookRoute => Boolean(h) && typeof h === "object" && typeof (h as WebhookRoute).name === "string")
      .map((h) => ({
        ...h,
        name: String(h.name),
        enabled: Boolean(h.enabled),
        url: typeof h.url === "string" ? h.url : "",
        secret_set: Boolean(h.secret_set),
        events: Array.isArray(h.events) ? h.events.map(String) : [],
      }));
  }, [data]);

  const platformEnabled = Boolean((data as WebhooksPayload | null)?.enabled);
  const activeCount = hooks.filter((h) => h.enabled).length;

  // ── أفعال CRUD حقيقية على هرمس ──
  const toggleHook = (h: WebhookRoute) =>
    run({
      id: `toggle-${h.name}`,
      path: `/api/webhooks/${encodeURIComponent(h.name)}/enabled`,
      method: "PUT",
      body: { enabled: !h.enabled },
      successAr: h.enabled ? `«${h.name}» اتوقف` : `«${h.name}» اتفعّل`,
    }).then((r) => {
      if (r.ok) refresh();
      return r;
    });

  const deleteHook = (h: WebhookRoute) =>
    run({
      id: `delete-${h.name}`,
      path: `/api/webhooks/${encodeURIComponent(h.name)}`,
      method: "DELETE",
      successAr: `«${h.name}» اتمسح من هرمس`,
    }).then((r) => {
      if (r.ok) {
        setConfirmDelete(null);
        refresh();
      }
      return r;
    });

  const createHook = (v: { name: string; description: string; prompt: string; deliver: string; events: string }) =>
    run({
      id: "create-hook",
      path: "/api/webhooks",
      method: "POST",
      body: {
        name: v.name,
        ...(v.description ? { description: v.description } : {}),
        ...(v.prompt ? { prompt: v.prompt } : {}),
        ...(v.deliver ? { deliver: v.deliver } : {}),
        events: v.events.split(",").map((e) => e.trim()).filter(Boolean),
      },
      successAr: `«${v.name}» اتسجل في هرمس`,
    }).then((r) => {
      if (r.ok) {
        // هرمس بيرجع الرابط + سر لمرة واحدة — بنعرضه مرة واحدة بس
        const d = (r.data ?? {}) as { url?: string; secret?: string; name?: string };
        if (d && typeof d === "object" && (d.secret || d.url)) {
          setOneTimeSecret({ name: v.name, url: d.url, secret: d.secret });
        }
        setShowCreate(false);
        refresh();
      }
      return r;
    });

  const enablePlatform = () =>
    run({
      id: "enable-platform",
      path: "/api/webhooks/enable",
      method: "POST",
      successAr: "منصة الويب هوكس في هرمس اتفعّلت (لو محتاجة إعادة تشغيل للبوابة هرمس هيعملها)",
    }).then((r) => {
      if (r.ok) refresh();
      return r;
    });

  return (
    <PageFrame
      title="الويب هوكس"
      icon="🪝"
      subtitle="اشتراكات الويب هوكس الحقيقية في هرمس — إنشاء وتفعيل وحذف بتأثير فعلي"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />

      {/* رسائل الأفعال */}
      {notice ? (
        <p role="status" className="mb-3 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-2.5 text-xs font-bold text-emerald-200">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="mb-3 rounded-2xl border border-red-400/30 bg-red-400/10 px-4 py-2.5 text-xs font-bold text-red-200">
          {actionError}
          <button type="button" onClick={() => setActionError(null)} className="ms-2 underline">إخفاء</button>
        </p>
      ) : null}

      {/* السر اللمرة الواحدة بعد الإنشاء */}
      {oneTimeSecret ? (
        <div role="alertdialog" aria-label="سر الويب هوك الجديد" className="mb-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
          <p className="flex items-center gap-2 text-xs font-bold text-amber-200">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            سر «{oneTimeSecret.name}» بيتعرض مرة واحدة بس — انسخه دلوقتي (مش هنقدر نجيبه تاني):
          </p>
          {oneTimeSecret.url ? (
            <p dir="ltr" className="mt-2 break-all rounded-lg bg-black/40 px-2.5 py-1.5 font-mono text-[11px] text-emerald-200">
              {oneTimeSecret.url}
            </p>
          ) : null}
          {oneTimeSecret.secret ? (
            <div className="mt-2 flex items-center gap-2">
              <code dir="ltr" className="min-w-0 flex-1 break-all rounded-lg bg-black/40 px-2.5 py-1.5 font-mono text-[11px] text-amber-200">
                {oneTimeSecret.secret}
              </code>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(oneTimeSecret.secret ?? "");
                  setNotice("السر اتنسخ ✓");
                }}
                className="gap-1.5"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" /> نسخ
              </Button>
            </div>
          ) : null}
          <div className="mt-2 flex justify-end">
            <Button variant="ghost" size="sm" onClick={() => setOneTimeSecret(null)}>تم — خزّنته</Button>
          </div>
        </div>
      ) : null}

      {error && !data ? (
        <ErrorBanner error={error} onRetry={refresh} />
      ) : loading && !data ? (
        <PageSkeleton rows={5} />
      ) : (
        <>
          {/* إحصائيات + حالة المنصة */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="الاشتراكات" value={hooks.length} hint="مسجلة في هرمس" />
            <StatCard label="النشطة" value={activeCount} tone={activeCount > 0 ? "good" : "warn"} />
            <StatCard
              label="منصة الويب هوكس"
              value={platformEnabled ? "مفعّلة" : "معطّلة"}
              tone={platformEnabled ? "good" : "warn"}
              hint={data?.base_url ? String(data.base_url) : "—"}
            />
            <StatCard label="بسر محفوظ" value={hooks.filter((h) => h.secret_set).length} hint="signature متحقق" />
          </div>

          {/* تفعيل المنصة لو معطّلة */}
          {!platformEnabled ? (
            <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
              <p className="text-xs font-semibold leading-5 text-amber-200">
                منصة الويب هوكس في هرمس معطّلة — الاشتراكات مش بتستقبل أحداث لحد ما تتفعّل.
              </p>
              <Button variant="outline" size="sm" onClick={enablePlatform} disabled={pending === "enable-platform"} className="gap-1.5 shrink-0">
                {pending === "enable-platform" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Zap className="h-3.5 w-3.5" aria-hidden="true" />}
                تفعيل منصة الويب هوكس
              </Button>
            </div>
          ) : null}

          {/* إنشاء */}
          <SectionCard
            title="ويب هوك جديد"
            desc="بيتسجل في هرمس عبر POST /api/webhooks — والسر بيتعرض مرة واحدة بعد الإنشاء"
            actions={
              <Button variant="outline" size="sm" onClick={() => { setShowCreate((s) => !s); setNotice(null); setActionError(null); }} aria-expanded={showCreate}>
                {showCreate ? "إلغاء" : <><Plus className="h-4 w-4" aria-hidden="true" /> ويب هوك جديد</>}
              </Button>
            }
          >
            {showCreate ? <CreateHookForm onCreate={createHook} pending={pending === "create-hook"} /> : (
              <p className="text-xs leading-6 text-sl-dim">
                الاشتراك بيسلّم أحداث هرمس (نهاية مهام cron…) لقناة تسليم (لوج/تليجرام/واتساب)، ولو فيه برومبت — وكيل هرمس بيعالج الحدث قبل التسليم.
              </p>
            )}
          </SectionCard>

          {/* الصفوف */}
          <SectionCard
            title="الاشتراكات المسجلة"
            actions={
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {hooks.length} اشتراك
              </span>
            }
          >
            {hooks.length === 0 ? (
              <EmptyState text="مفيش اشتراكات ويب هوكس في هرمس — أنشئ أول واحد من فوق." icon="🪝" />
            ) : (
              <ul className="space-y-2.5">
                {hooks.map((h) => {
                  const busy = pending === `toggle-${h.name}` || pending === `delete-${h.name}`;
                  return (
                    <li
                      key={h.name}
                      className="rounded-2xl border border-sl-line bg-sl-surface2 p-3.5 transition-colors hover:border-violet-400/30"
                      aria-label={`ويب هوك ${h.name}`}
                    >
                      {/* الاسم + الحالة */}
                      <div className="flex flex-wrap items-center gap-2">
                        <code dir="ltr" className="min-w-0 truncate rounded-full border border-violet-400/30 bg-violet-400/10 px-2.5 py-0.5 font-mono text-[10px] font-bold text-violet-300">
                          {h.name}
                        </code>
                        <span className={cn(
                          "rounded-full px-2.5 py-0.5 text-[11px] font-bold",
                          h.enabled ? "bg-emerald-400/15 text-emerald-300" : "bg-white/10 text-sl-dim",
                        )}>
                          {h.enabled ? "نشط" : "متوقف"}
                        </span>
                        {h.secret_set ? (
                          <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-[10px] font-bold text-emerald-300" title="التوقيع متحقق">
                            <ShieldCheck className="inline h-3 w-3" aria-hidden="true" /> سر محفوظ
                          </span>
                        ) : null}
                        <span className="ms-auto flex items-center gap-1.5">
                          {/* تفعيل/إيقاف حقيقي */}
                          <button
                            type="button"
                            role="switch"
                            aria-checked={h.enabled}
                            aria-label={`${h.enabled ? "إيقاف" : "تفعيل"} ${h.name}`}
                            disabled={busy}
                            onClick={() => toggleHook(h)}
                            title={h.enabled ? "إيقاف الاشتراك (PUT enabled:false)" : "تفعيل الاشتراك (PUT enabled:true)"}
                            className={cn(
                              "flex h-11 items-center rounded-full border px-3 text-[11px] font-bold transition-colors",
                              h.enabled
                                ? "border-amber-400/40 bg-amber-400/10 text-amber-300 hover:bg-amber-400/20"
                                : "border-emerald-400/40 bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/20",
                              busy && "opacity-50",
                            )}
                          >
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : h.enabled ? "إيقاف" : "تفعيل"}
                          </button>
                          {/* حذف حقيقي */}
                          {confirmDelete === h.name ? (
                            <span className="flex items-center gap-1">
                              <Button variant="destructive" size="sm" disabled={busy} onClick={() => deleteHook(h)}>تأكيد الحذف</Button>
                              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(null)}>إلغاء</Button>
                            </span>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => setConfirmDelete(h.name)}
                              title="حذف الاشتراك من هرمس"
                              className="gap-1 px-2 text-red-300 hover:border-red-400/40 hover:bg-red-400/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span className="sr-only">حذف {h.name}</span>
                            </Button>
                          )}
                        </span>
                      </div>

                      {/* الوصف + الرابط المقنّع */}
                      {h.description ? <p className="mt-1.5 text-[11px] leading-5 text-sl-dim">{h.description}</p> : null}
                      {h.url ? (
                        <p dir="ltr" className="mt-2 truncate rounded-lg bg-black/40 px-2.5 py-1.5 font-mono text-[11px] text-sl-dim" title="الرابط مقنّع لأمان المسار">
                          {maskUrl(h.url)}
                        </p>
                      ) : null}

                      {/* التفاصيل */}
                      <div className="mt-2.5 grid grid-cols-3 gap-2">
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold text-sl-dim">الأحداث</p>
                          <p dir="ltr" className="mt-0.5 truncate font-mono text-[11px] font-bold text-sl-ink">
                            {h.events.length ? h.events.join(", ") : "—"}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold text-sl-dim">التسليم</p>
                          <p dir="ltr" className="mt-0.5 truncate font-mono text-[11px] font-bold text-sl-ink">
                            {h.deliver || "log"}
                            {h.deliver_only ? " (بلا وكيل)" : ""}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold text-sl-dim">اتعمل</p>
                          <p className="mt-0.5 text-[11px] font-bold text-sl-ink">{relTimeAr(h.created_at ?? null)}</p>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>

          {/* شرح */}
          <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <Webhook className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            الصفحة دي واجهة مبسطة فوق صفحة الويب هوكس في داشبورد هرمس (HERMES-FIRST): القراءة من
            <span className="font-mono text-emerald-200"> GET /api/webhooks</span>، والإنشاء/التفعيل/الحذف أفعال حقيقية على هرمس —
            بتشتغل بصلاحية الأدمن بس. الروابط مقنّعة للعرض، والسر بيتعرض مرة واحدة عند الإنشاء بس (زي سلوك هرمس نفسه).
          </p>
        </>
      )}
    </PageFrame>
  );
}
