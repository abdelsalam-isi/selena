// ═══════════════════════════════════════════════════════════════════
// صفحة «المزودون والمفاتيح» للأدمن 🔌 — حالة مفاتيح مزودي الموديلات من
// dashboard GET /api/admin/provider-keys.
// V36-6b: الشكل الحقيقي (config_env.py:904-928):
//   {providers:[{slug,label,env_key,is_set,masked,models_url,note}]}
// — slug→المعرّف، label→الاسم، env_key→اسم متغير البيئة (اسم مش سر)،
// is_set→«مضبوط/غير مضبوط»، masked→القيمة المقنّعة من السيرفر نفسه
// (redact_key — عمرها ما بتكشف السر). آخر استخدام: مفيش مصدر له في
// الرد → اتشال بصدق. قراءة فقط (للإضافة/الاختبار: POST …/test أدمن).
// ═══════════════════════════════════════════════════════════════════
"use client";
import { useCallback, useState } from "react";

import { useMemo } from "react";
import { KeyRound, Lock, EyeOff, Eye, Pencil, Trash2, Plug, ExternalLink } from "lucide-react";
import { PageFrame, RefreshBtn, StatCard, PreviewNote, PageSkeleton, EmptyState, ErrorBanner, usePlatformData } from "./page-kit";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// ─── الشكل الحقيقي من الباك-إند ───────────────────────────────────
interface ProviderKeyEntry {
  slug?: string;
  label?: string;
  env_key?: string | null;
  is_set?: boolean;
  masked?: string | null;
  models_url?: string | null;
  note?: string | null;
}
interface ProviderKeysPayload {
  providers?: ProviderKeyEntry[];
  [k: string]: unknown;
}

/** توحيد أي مدخل راجع من الإنتاج لأشكال العرض (بلا أي تخمين) */
function toEntry(raw: ProviderKeyEntry, i: number) {
  const provider = String(raw.slug ?? "").trim() || `provider-${i + 1}`;
  const name = String(raw.label ?? "").trim() || provider;
  const envKey = typeof raw.env_key === "string" ? raw.env_key : "";
  const isSet = raw.is_set === true;
  const masked = typeof raw.masked === "string" && raw.masked.trim() ? raw.masked : null;
  const note = typeof raw.note === "string" && raw.note.trim() ? raw.note : null;
  const modelsUrl = typeof raw.models_url === "string" && raw.models_url.trim() ? raw.models_url : null;
  return { provider, name, envKey, isSet, masked, note, modelsUrl };
}
type ProviderEntry = ReturnType<typeof toEntry>;

const PROVIDER_ICON: Record<string, string> = {
  openrouter: "🧠",
  gemini: "✨",
  deepinfra: "⚡",
  agentrouter: "🛰",
  openai: "🔊",
  zhipu: "🎨",
};

function providerIcon(provider: string): string {
  return PROVIDER_ICON[provider.toLowerCase()] ?? "🔌";
}

export default function EnvPage() {
  const [busy, setBusy] = useState<string | null>(null);
  const [dlg, setDlg] = useState<{ envKey: string; provider: string } | null>(null);
  const [val, setVal] = useState("");

  const envCall = useCallback(async (key: string, url: string, method: string, body?: unknown) => {
    setBusy(key);
    try {
      const res = await fetch(url, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
      const d = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) throw new Error(String((d as { error?: { message?: string } })?.error?.message ?? (d as { detail?: string }).detail ?? `فشل (${res.status})`));
      return d;
    } catch (e) {
      toast({ title: "فشل الإجراء", description: (e as Error).message, variant: "destructive" });
      return null;
    } finally { setBusy(null); }
  }, []);

  const revealKey = useCallback(async (envKey: string) => {
    const d = await envCall(`rev-${envKey}`, "/selena/api/env/reveal", "POST", { key: envKey });
    if (d) { setDlg({ envKey, provider: envKey }); setVal(String((d as { value?: string }).value ?? "")); }
  }, [envCall]);

  const saveKey = useCallback(async () => {
    if (!dlg) return;
    const d = await envCall(`set-${dlg.envKey}`, "/selena/api/env", "PUT", { key: dlg.envKey, value: val });
    if (d) { toast({ title: "اتحفظ المفتاح" }); setDlg(null); }
  }, [dlg, val, envCall]);

  const delKey = useCallback(async (envKey: string) => {
    const d = await envCall(`del-${envKey}`, "/selena/api/env", "DELETE", { key: envKey });
    if (d) toast({ title: "اتمسح المفتاح" });
  }, [envCall]);

  const { data, loading, error, preview, refresh } = usePlatformData<ProviderKeysPayload>(
    "dashboard",
    "/api/admin/provider-keys",
    "GET",
  );

  // تحصين ضد شكل الباك-إند: المزودين لازم مصفوفة كائنات
  const providers = useMemo(
    () =>
      (Array.isArray(data?.providers) ? (data.providers as ProviderKeyEntry[]) : [])
        .filter((p): p is ProviderKeyEntry => Boolean(p) && typeof p === "object")
        .map(toEntry),
    [data]
  );
  const okCount = providers.filter((p) => p.isSet).length;
  const missingCount = providers.length - okCount;

  return (
    <PageFrame
      title="المزودون والمفاتيح"
      icon="🔌"
      subtitle="حالة مفاتيح مزودي الموديلات على السيرفر — من غير ما المفتاح يظهر أبدًا"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* تذكير الأمان */}
      <div className="mb-3 flex items-center gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-400/10 p-4">
        <Lock className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
        <p className="text-xs leading-6 text-emerald-200">
          القيم المعروضة <strong>مقنّعة من السيرفر نفسه</strong> (redact_key) — الصفحة بتعرض حالة كل
          مفتاح واسم متغير البيئة الخاص بيه بس، من غير أي جزء كامل من قيمة المفتاح.
        </p>
      </div>

      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : providers.length === 0 ? (
        <EmptyState text="مفيش مزودين راجعين من الباك-إند — جرّب التحديث." icon="🔌" />
      ) : (
        <>
          {/* إحصائيات */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="المزودين" value={providers.length} hint="مسجّلين في المنصة" />
            <StatCard label="مفاتيح مضبوطة" value={okCount} tone="good" hint="is_set" />
            <StatCard label="مفاتيح ناقصة" value={missingCount} tone={missingCount ? "bad" : "default"} hint="محتاجة إضافة" />
            <StatCard label="التغطية" value={providers.length ? `${Math.round((okCount / providers.length) * 100)}٪` : "—"} hint="من المزودين" />
          </div>

          {/* كروت المزودين */}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {providers.map((p, i) => (
              <article
                key={`${p.provider}-${i}`}
                aria-label={`مزود ${p.name}`}
                className={cn(
                  "rounded-2xl border bg-sl-surface p-4 transition-colors",
                  p.isSet ? "border-sl-line" : "border-red-400/30",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border text-xl",
                        p.isSet ? "border-sl-line bg-sl-surface2" : "border-red-400/30 bg-red-400/10",
                      )}
                    >
                      {providerIcon(p.provider)}
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-extrabold text-sl-ink" dir="auto">{p.name}</h2>
                      {p.envKey ? (
                        <p className="truncate font-mono text-[10px] text-sl-dim" dir="ltr">{p.envKey}</p>
                      ) : null}
                    </div>
                  </div>
                  {/* شريحة الحالة من is_set مباشرة */}
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold",
                      p.isSet ? "bg-emerald-400/15 text-emerald-300" : "bg-red-400/15 text-red-300",
                    )}
                  >
                    {p.isSet ? "مضبوط" : "غير مضبوط"}
                  </span>
                </div>

                <div className="mt-3 space-y-2 border-t border-sl-line/60 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-sl-dim">
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      المفتاح
                    </span>
                    {p.isSet && p.masked ? (
                      <code dir="ltr" className="max-w-[60%] truncate rounded-lg bg-black/30 px-2.5 py-1 font-mono text-xs tracking-wide text-sl-ink">
                        {p.masked}
                      </code>
                    ) : p.isSet ? (
                      <code dir="ltr" className="rounded-lg bg-black/30 px-2.5 py-1 font-mono text-xs tracking-widest text-sl-ink">
                        ••••••••
                      </code>
                    ) : (
                      <span className="flex items-center gap-1.5 text-xs font-bold text-red-300">
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                        مفيش مفتاح
                      </span>
                    )}
                  </div>
                  {p.envKey ? (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy !== null} onClick={() => void revealKey(String(p.envKey))} className="flex h-9 items-center gap-1 rounded-xl border border-sl-line px-2.5 text-[11px] font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50">
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />إظهار
                      </button>
                      <button type="button" disabled={busy !== null} onClick={() => { setVal(""); setDlg({ envKey: String(p.envKey), provider: p.name }); }} className="flex h-9 items-center gap-1 rounded-xl border border-sl-line px-2.5 text-[11px] font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50">
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />تعيين
                      </button>
                      <button type="button" disabled={busy !== null} onClick={() => void delKey(String(p.envKey))} className="flex h-9 items-center gap-1 rounded-xl border border-red-400/30 px-2.5 text-[11px] font-bold text-red-200 hover:bg-red-400/10 disabled:opacity-50">
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />حذف
                      </button>
                    </div>
                  ) : null}
                  {p.modelsUrl ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-sl-dim">كتالوج الموديلات</span>
                      <a
                        href={p.modelsUrl}
                        target="_blank"
                        rel="noreferrer"
                        dir="ltr"
                        className="inline-flex items-center gap-1 truncate font-mono text-[10px] font-bold text-violet-300 hover:underline"
                      >
                        <span className="max-w-[180px] truncate">{p.modelsUrl.replace(/^https?:\/\//, "")}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </a>
                    </div>
                  ) : null}
                  {p.note ? (
                    <p className="rounded-lg bg-amber-400/10 px-2.5 py-1.5 text-[11px] leading-5 text-amber-200" dir="auto">
                      {p.note}
                    </p>
                  ) : !p.isSet ? (
                    <p className="rounded-lg bg-red-400/10 px-2.5 py-1.5 text-[11px] leading-5 text-red-200">
                      المفتاح ناقص من متغيرات البيئة — المزود مش بيستخدم حاليًا لحد ما يتضاف.
                    </p>
                  ) : null}
                </div>
              </article>
            ))}
          </div>

          <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <Plug className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            المزودين دول بيغذّوا تشكيلة الموديلات في المنصة — إضافة أو تدوير مفتاح بيتم من متغيرات
            البيئة على السيرفر (<span dir="ltr" className="font-mono">.env</span> ب اسم المتغير الظاهر
            في كل كرت)، والصفحة دي للعرض فقط
            (<span dir="ltr" className="font-mono">GET /api/admin/provider-keys</span>).
          </p>
        </>
      )}
      <Dialog open={dlg !== null} onOpenChange={(o) => (o ? undefined : setDlg(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{`المفتاح`}</DialogTitle>
            <DialogDescription dir="ltr">{dlg?.envKey ?? ""}</DialogDescription>
          </DialogHeader>
          <Input dir="ltr" value={val} onChange={(e) => setVal(e.target.value)} className="h-11 bg-sl-surface2 font-mono text-xs" />
          <DialogFooter>
            <button type="button" onClick={() => void saveKey()} disabled={busy !== null} className="h-11 rounded-2xl bg-violet-500/80 px-4 text-sm font-bold text-white hover:bg-violet-500 disabled:opacity-50">{`حفظ`}</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </PageFrame>
  );
}
