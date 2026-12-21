// ═══════════════════════════════════════════════════════════════════
// البروفايلات (👤) — بروفايلات هرمس الحقيقية من GET /api/profiles.
// V36-6b: الشكل الحقيقي (profiles.py:78-93):
//   {profiles:[{name,path,is_default,model,provider,has_env,
//    skill_count,gateway_running,description,display_name,…}]}
// بروفايلات هرمس = بيئات مسارات منفصلة (لكل واحد مجلد + SOUL.md +
// مهاراته + .env اختياري) — مش شخصيات MoA.
// إصلاحات الأمانة:
//  • مفيش ديمو نهائيًا — المعاينة (preview:true) ببشارة معلنة مع
//    فراغ/خطأ صادق (البوابة على الإنتاج بس)، مش سقوط على ديمو MoA قديم.
//  • عدّادات «الجلسات» اتشالت — الحقل مش موجود في الرد أصلًا (كان بيظهر
//    0 وكأنه حي). بدالها: skill_count + gateway_running + has_env.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useMemo, useState } from "react";
import { Cpu, FolderCog, Sparkles, Power, Plus, Pencil, Trash2, Star, Wand2, ScrollText, TerminalSquare } from "lucide-react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote,
  EmptyState, ErrorBanner, PageSkeleton, usePlatformData,
} from "./page-kit";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// ─── الأنواع (الشكل الحقيقي) ─────────────────────────────────────
interface ProfileRow {
  name: string;
  path: string;
  isDefault: boolean;
  model: string | null;
  provider: string | null;
  hasEnv: boolean;
  skillCount: number | null;
  gatewayRunning: boolean;
  description: string | null;
}

// ─── أدوات ترويض الرد الحقيقي ─────────────────────────────────────
function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

function normProfile(p: unknown): ProfileRow | null {
  const o = asRecord(p);
  if (!o) return null;
  const name = str(o.name) || str(o.display_name);
  if (!name) return null;
  const model = str(o.model) || null;
  const provider = str(o.provider) || null;
  const desc = str(o.description) || null;
  return {
    name,
    path: str(o.path),
    isDefault: o.is_default === true,
    model: model || null,
    provider: provider || null,
    hasEnv: o.has_env === true,
    skillCount: num(o.skill_count),
    gatewayRunning: o.gateway_running === true,
    description: desc || null,
  };
}

function rowsFrom(payload: unknown): ProfileRow[] {
  const arr = Array.isArray(payload)
    ? payload
    : asRecord(payload)?.profiles;
  if (!Array.isArray(arr)) return [];
  return arr.map(normProfile).filter((p): p is ProfileRow => p !== null);
}

// ─── عناصر العرض ──────────────────────────────────────────────────
function avatarText(p: ProfileRow): string {
  return p.name.trim().charAt(0) || "👤";
}

function ProfileCard({ p, onAct, onDlg, onDel, onAuto, busy }: { p: ProfileRow; onAct: (p: ProfileRow) => void; onDlg: (k: "rename" | "desc" | "soul" | "model" | "setup", p: ProfileRow) => void; onDel: (p: ProfileRow) => void; onAuto: (p: ProfileRow) => void; busy: string | null }) {
  return (
    <article className="flex gap-3 rounded-2xl border border-sl-line bg-sl-surface p-4">
      {/* أفاتار البروفايل */}
      <div
        aria-hidden="true"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-violet-400/30 bg-violet-400/10 text-xl font-extrabold select-none"
      >
        {avatarText(p)}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-extrabold text-sl-ink" dir="auto">{p.name}</h3>
          {p.isDefault ? (
            <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">الافتراضي</span>
          ) : null}
          {/* بوابة البروفايل — gateway_running الحقيقية */}
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold",
              p.gatewayRunning ? "bg-emerald-400/15 text-emerald-300" : "bg-white/10 text-sl-dim"
            )}
          >
            <Power className="h-2.5 w-2.5" aria-hidden="true" />
            {p.gatewayRunning ? "بوابة متشغلة" : "بوابة متوقفة"}
          </span>
          {p.hasEnv ? (
            <span className="rounded-full bg-violet-400/10 px-2 py-0.5 text-[10px] font-bold text-violet-300" title="البروفايل عنده ملف .env خاص بيه">
              .env خاص
            </span>
          ) : null}
        </div>

        {p.path ? (
          <p className="mt-1 truncate font-mono text-[10px] text-sl-dim" dir="ltr">{p.path}</p>
        ) : null}

        {p.description ? (
          <p className="mt-1 text-xs leading-6 text-sl-dim" dir="auto">{p.description}</p>
        ) : null}

        {/* الموديل الرئيسي — model/provider الحقيقية */}
        <div className="mt-2.5">
          <p className="mb-1 flex items-center gap-1 text-[10px] font-bold text-sl-dim">
            <Cpu className="h-3 w-3" aria-hidden="true" />
            الموديل الرئيسي
          </p>
          {p.model ? (
            <div className="flex flex-wrap gap-1.5">
              <span dir="ltr" className="rounded-full bg-white/5 px-2 py-0.5 font-mono text-[10px] font-semibold text-sl-ink">
                {p.provider ? `${p.provider}/` : ""}{p.model}
              </span>
            </div>
          ) : (
            <p className="text-[11px] text-sl-dim">غير محدد — البروفايل بياخد موديل الداشبورد</p>
          )}
        </div>

        {/* المهارات المثبتة — skill_count الحقيقية */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button type="button" onClick={() => onAct(p)} disabled={busy !== null} className="flex h-9 items-center gap-1 rounded-xl border border-sl-line px-2.5 text-[11px] font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50"><Star className="h-3.5 w-3.5" aria-hidden="true" />تعيين افتراضي</button>
          <button type="button" onClick={() => onDlg("rename", p)} disabled={busy !== null} className="flex h-9 items-center gap-1 rounded-xl border border-sl-line px-2.5 text-[11px] font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50"><Pencil className="h-3.5 w-3.5" aria-hidden="true" />إعادة تسمية</button>
          <button type="button" onClick={() => onDlg("model", p)} disabled={busy !== null} className="flex h-9 items-center gap-1 rounded-xl border border-sl-line px-2.5 text-[11px] font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50"><Cpu className="h-3.5 w-3.5" aria-hidden="true" />الموديل</button>
          <button type="button" onClick={() => onDlg("desc", p)} disabled={busy !== null} className="flex h-9 items-center gap-1 rounded-xl border border-sl-line px-2.5 text-[11px] font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50"><ScrollText className="h-3.5 w-3.5" aria-hidden="true" />الوصف</button>
          <button type="button" onClick={() => onAuto(p)} disabled={busy !== null} className="flex h-9 items-center gap-1 rounded-xl border border-sl-line px-2.5 text-[11px] font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50"><Wand2 className="h-3.5 w-3.5" aria-hidden="true" />وصف تلقائي</button>
          <button type="button" onClick={() => onDlg("soul", p)} disabled={busy !== null} className="flex h-9 items-center gap-1 rounded-xl border border-sl-line px-2.5 text-[11px] font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" />الروح SOUL</button>
          <button type="button" onClick={() => onDlg("setup", p)} disabled={busy !== null} className="flex h-9 items-center gap-1 rounded-xl border border-sl-line px-2.5 text-[11px] font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50"><TerminalSquare className="h-3.5 w-3.5" aria-hidden="true" />أمر الإعداد</button>
          <button type="button" onClick={() => onDel(p)} disabled={busy !== null} className="flex h-9 items-center gap-1 rounded-xl border border-red-400/30 px-2.5 text-[11px] font-bold text-red-200 hover:bg-red-400/10 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />حذف</button>
        </div>

        <p className="mt-2.5 flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          {p.skillCount != null ? (
            <span className="tabular-nums text-sl-ink">{p.skillCount.toLocaleString("ar-EG")}</span>
          ) : (
            <span className="text-sl-dim">غير متاح</span>
          )}
          مهارة مثبتة
        </p>
      </div>
    </article>
  );
}

// ─── الصفحة ────────────────────────────────────────────────────────
export default function ProfilesPage() {
  const [busy, setBusy] = useState<string | null>(null);
  const [dlg, setDlg] = useState<null | { kind: "rename" | "desc" | "soul" | "model" | "setup" | "create"; name?: string }>(null);
  const [val, setVal] = useState("");

  // ملاحظة: usePlatformData هنا قبل call لأن call يستدعي refresh في نجاحه —
  // تعريف refresh بعد call كان يسبب استخدام متغير قبل إعلانه.
  const { data, loading, error, preview, refresh } = usePlatformData<unknown>(
    "dashboard", "/api/profiles", "GET"
  );

  const call = useCallback(async (key: string, url: string, method: string, body?: unknown) => {
    setBusy(key);
    try {
      const res = await fetch(url, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
      const d = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) throw new Error(String((d as { error?: { message?: string } })?.error?.message ?? (d as { detail?: string }).detail ?? `فشل (${res.status})`));
      toast({ title: "تم" });
      refresh();
      return d;
    } catch (e) {
      toast({ title: "فشل الإجراء", description: (e as Error).message, variant: "destructive" });
      return null;
    } finally { setBusy(null); }
  }, [refresh]);

  const openDialog = useCallback(async (kind: "rename" | "desc" | "soul" | "model" | "setup" | "create", p?: ProfileRow) => {
    setVal("");
    setDlg({ kind, name: p?.name });
    if (!p) return;
    if (kind === "rename") setVal(p.name);
    else if (kind === "desc") setVal(p.description ?? "");
    else if (kind === "model") setVal(p.model ?? "");
    else if (kind === "soul") {
      const d = await call("soul-get", `/selena/api/profiles/${encodeURIComponent(p.name)}/soul`, "GET");
      setVal(String((d as { soul?: string } | null)?.soul ?? (d as { content?: string } | null)?.content ?? ""));
    } else if (kind === "setup") {
      const d = await call("setup", `/selena/api/profiles/${encodeURIComponent(p.name)}/setup-command`, "GET");
      setVal(String((d as { command?: string } | null)?.command ?? JSON.stringify(d)));
    }
  }, [call]);

  const submitDialog = useCallback(async () => {
    if (!dlg) return;
    const { kind, name } = dlg;
    const enc = name ? encodeURIComponent(name) : "";
    if (kind === "create") { if (!val.trim()) return; await call("create", "/selena/api/profiles", "POST", { name: val.trim() }); }
    else if (kind === "rename") { if (!val.trim()) return; await call("rename", `/selena/api/profiles/${enc}`, "PATCH", { name: val.trim() }); }
    else if (kind === "desc") { await call("desc", `/selena/api/profiles/${enc}/description`, "PUT", { description: val }); }
    else if (kind === "model") { await call("model", `/selena/api/profiles/${enc}/model`, "PUT", { model: val.trim() }); }
    else if (kind === "soul") { await call("soul", `/selena/api/profiles/${enc}/soul`, "PUT", { soul: val }); }
    setDlg(null);
  }, [dlg, val, call]);

  // V36 — الصفوف الحية بس؛ مفيش DEMO fallback
  const rows = useMemo(() => rowsFrom(data), [data]);

  const runningCount = rows.filter((p) => p.gatewayRunning).length;
  const skillsTotal = rows.reduce((s, p) => s + (p.skillCount ?? 0), 0);

  return (
    <PageFrame
      title="البروفايلات"
      icon="👤"
      subtitle="بروفايلات هرمس — بيئات عمل منفصلة بمهارات ومفاتيحها الخاصة"
      actions={
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => void openDialog("create")} disabled={busy !== null} className="flex h-10 items-center gap-1.5 rounded-full border border-violet-400/40 px-3 text-xs font-bold text-violet-200 hover:bg-violet-400/10 disabled:opacity-50">
            <Plus className="h-4 w-4" aria-hidden="true" />{`بروفايل جديد`}
          </button>
          <RefreshBtn onClick={refresh} loading={loading} />
        </div>
      }
    >
      <PreviewNote show={preview} />

      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* إحصائيات */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="البروفايلات" value={rows.length.toLocaleString("ar-EG")} hint="بيئات هرمس" />
        <StatCard label="بوابات متشغلة" value={runningCount.toLocaleString("ar-EG")} tone={runningCount ? "good" : "warn"} />
        <StatCard label="إجمالي المهارات" value={skillsTotal.toLocaleString("ar-EG")} hint="مثبتة عبر البروفايلات" />
        <StatCard label="الافتراضي" value={rows.some((p) => p.isDefault) ? "1" : "0"} hint="is_default" />
      </div>

      {/* كروت البروفايلات */}
      <SectionCard title="بيئات البروفايلات">
        {loading && !data ? (
          <PageSkeleton rows={4} />
        ) : rows.length === 0 ? (
          <EmptyState text="مفيش بروفايلات مرجعة من الباك-إند — جرّب التحديث أو راجع الصلاحيات." icon="👤" />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {rows.map((p) => (
              <ProfileCard
                key={p.name}
                p={p}
                busy={busy}
                onAct={(x) => void call(`act-${x.name}`, "/selena/api/profiles/active", "POST", { name: x.name })}
                onDlg={(k, x) => void openDialog(k, x)}
                onDel={(x) => void call(`del-${x.name}`, `/selena/api/profiles/${encodeURIComponent(x.name)}`, "DELETE")}
                onAuto={(x) => void call(`auto-${x.name}`, `/selena/api/profiles/${encodeURIComponent(x.name)}/describe-auto`, "POST", {})}
              />
            ))}
          </div>
        )}
      </SectionCard>

      <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <FolderCog className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
        البروفايلات من <span dir="ltr" className="font-mono text-sl-ink">GET /api/profiles</span> — دي
        بيئات هرمس المنفصلة: كل بروفايل مجلد خاص بيه فيه
        <span dir="ltr" className="font-mono text-sl-ink">SOUL.md</span> وشخصيته ومهاراته المثبتة
        (skill_count) وموديله الرئيسي، وله بوابة تشتغل باسمه (gateway_running) وملف
        <span dir="ltr" className="font-mono text-sl-ink">.env</span> اختياري لمفاتيحه.
      </p>
      <Dialog open={dlg !== null} onOpenChange={(o) => (o ? undefined : setDlg(null))}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{
              dlg?.kind === "create" ? `بروفايل جديد` :
              dlg?.kind === "rename" ? `إعادة تسمية` :
              dlg?.kind === "model" ? `الموديل الرئيسي` :
              dlg?.kind === "desc" ? `الوصف` :
              dlg?.kind === "soul" ? `الروح (SOUL.md)` : `أمر الإعداد`
            }</DialogTitle>
            <DialogDescription>{dlg?.name ? dlg.name : `اسم البروفايل الجديد`}</DialogDescription>
          </DialogHeader>
          {dlg?.kind === "soul" || dlg?.kind === "setup" ? (
            <textarea dir="ltr" value={val} onChange={(e) => setVal(e.target.value)} readOnly={dlg?.kind === "setup"} className="slim-scroll h-64 w-full rounded-xl border border-sl-line bg-sl-surface2 p-3 font-mono text-[11px] text-sl-ink" />
          ) : (
            <Input value={val} onChange={(e) => setVal(e.target.value)} className="h-11 bg-sl-surface2" dir="auto" />
          )}
          <DialogFooter>
            {dlg?.kind !== "setup" ? (
              <button type="button" onClick={() => void submitDialog()} disabled={busy !== null} className="h-11 rounded-2xl bg-violet-500/80 px-4 text-sm font-bold text-white hover:bg-violet-500 disabled:opacity-50">{`حفظ`}</button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </PageFrame>
  );
}
