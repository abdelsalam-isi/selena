// ═══════════════════════════════════════════════════════════════════
// لوحة إعدادات الأدمن (أمر المالك: «تعملي زرار جديد ف الإعدادات بتاعت
// الادمن اني لما اعمل من خلاله تحديث لهيرمس تلقائي بعديها يتفعل الباتش
// بتاع سيلينا علشان ترجع لطبيعتها») + حالة النظام + الوضع الليلي
// والخروج (اتنقلوا هنا بعد شيل الهيدر).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, ShieldCheck, Sun, Moon, LogOut, Terminal, RefreshCw } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import { selenaApi } from "@/lib/selena/client";
import { PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote, DataRow, StatusBadge } from "./page-kit";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface UpdateState {
  running: boolean;
  lastRun: { at: string; ok: boolean; log: string[] } | null;
  mode: "prod" | "preview";
}

/** شكل فحص التحديث من هرمس نفسه (UpdateCheckResponse) */
interface HermesUpdateCheck {
  install_method?: string;
  current_version?: string;
  behind?: number | null;
  update_available?: boolean;
  can_apply?: boolean;
  update_command?: string;
  message?: string | null;
}

export default function AdminHubPage() {
  const user = useSelena((s) => s.user);
  const theme = useSelena((s) => s.theme);
  const toggleTheme = useSelena((s) => s.toggleTheme);
  const logout = useSelena((s) => s.logout);
  const openOverlay = useSelena((s) => s.openOverlay);
  const [state, setState] = useState<UpdateState | null>(null);
  const [updating, setUpdating] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const logEndRef = useRef<HTMLDivElement>(null);
  const [updateCheck, setUpdateCheck] = useState<HermesUpdateCheck | null>(null);
  const [checkLoading, setCheckLoading] = useState(false);

  // HERMES-FIRST (P0-5): فحص التحديث من هرمس نفسه —
  // GET /api/hermes/update/check عبر platform.call (أدمن)
  const checkHermesUpdate = useCallback(async () => {
    setCheckLoading(true);
    try {
      const res = (await selenaApi.rpc("platform.call", {
        service: "dashboard",
        path: "/api/hermes/update/check",
        method: "GET",
      })) as { preview?: boolean; ok?: boolean; data?: HermesUpdateCheck };
      const d = res && typeof res === "object" && res.data ? res.data : null;
      setUpdateCheck(d && typeof d === "object" ? d : null);
    } catch {
      setUpdateCheck(null);
    } finally {
      setCheckLoading(false);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/selena/api/admin/hermes-update", { cache: "no-store" });
      setState((await res.json()) as UpdateState);
    } catch {
      setState({ running: false, lastRun: null, mode: "preview" });
    }
  }, []);

  useEffect(() => {
    void load();
    void checkHermesUpdate();
  }, [load, checkHermesUpdate]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: "nearest" });
  }, [log]);

  const runUpdate = async () => {
    setUpdating(true);
    setLog([]);
    try {
      const res = await fetch("/selena/api/admin/hermes-update", { method: "POST" });
      const j = (await res.json()) as { ok?: boolean; log?: string[]; error?: { message?: string }; preview?: boolean };
      // تحصين ضد شكل الباك-إند: اللوج لازم مصفوفة — أي حاجة تانية بتتحول لفاضي
      setLog(Array.isArray(j.log) ? j.log.map((l) => (typeof l === "string" ? l : String(l))) : []);
      if (res.ok && j.ok !== false) {
        toast({ title: "هيرمس اتحدّث وباتش سيلينا اتفعّل ✓", description: j.preview ? "(وضع معاينة)" : "سيلينا رجعت لطبيعتها" });
      } else {
        toast({ title: "التحديث رجع تحذير", description: j.error?.message ?? "راجع اللوج تحت", variant: "destructive" });
      }
      void load();
    } catch (err) {
      toast({ title: "التحديث فشل", description: (err as Error).message, variant: "destructive" });
    } finally {
      setUpdating(false);
    }
  };

  const isAdmin = user?.role === "admin" || user?.role === "superadmin";

  return (
    <PageFrame
      title="إعدادات الأدمن"
      icon="🛡"
      subtitle="تحديث هيرمس + باتش سيلينا · حالة النظام · الحساب"
      actions={<RefreshBtn onClick={() => void load()} loading={false} />}
    >
      <PreviewNote show={state?.mode === "preview"} />

      {!isAdmin ? (
        <div className="rounded-2xl border border-amber-300/30 bg-amber-300/10 p-4 text-sm font-semibold text-amber-200">
          الصفحة دي للأدمن بس — دخولك الحالي {user?.displayName ?? "ضيف"} ({user?.role ?? "user"}).
        </div>
      ) : null}

      {/* زرار تحديث هيرمس (أمر المالك الحرفي) */}
      <SectionCard
        title="تحديث هيرمس + تفعيل باتش سيلينا"
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={() => void checkHermesUpdate()}
              disabled={checkLoading}
              title="فحص التحديثات من هرمس نفسه (GET /api/hermes/update/check)"
              className="gap-2"
            >
              <RefreshCw className={cn("h-4 w-4", checkLoading && "animate-spin")} aria-hidden="true" />
              فحص من هرمس
            </Button>
            <Button
              onClick={() => void runUpdate()}
              disabled={updating || state?.running || !isAdmin}
              className="sl-grad-bg gap-2 text-white hover:opacity-90"
            >
              <Download className={cn("h-4 w-4", updating && "animate-bounce")} aria-hidden="true" />
              {updating ? "التحديث شغّال…" : "حدّث هيرمس دلوقتي"}
            </Button>
          </div>
        }
      >
        <p className="text-xs leading-6 text-sl-dim">
          الزرار ده بيشتغل <strong className="text-sl-ink">hermes update</strong> (الـwrapper المحمي) — بيحدّث
          هيرمس لأحدث نسخة، وبعدها <strong className="text-sl-ink">باتش سيلينا</strong> بيتفعّل تلقائيًا
          (selena-restore: استرجاع ملفات الباتش + بوابة التجميع + إعادة تأكيد الأدمن + إعادة تشغيل
          الجيتاوي والداشبورد + فحص الصحة) — سيلينا بترجع لطبيعتها لوحدها.
        </p>
        {state?.lastRun ? (
          <div className="mt-3">
            <DataRow
              label="آخر تحديث"
              value={
                <span className="flex items-center gap-2">
                  {new Date(state.lastRun.at).toLocaleString("ar-EG")}
                  <StatusBadge status={state.lastRun.ok ? "ok" : "error"} />
                </span>
              }
            />
          </div>
        ) : (
          <p className="mt-3 text-xs text-sl-dim">لسه مفيش تحديث اتعمل من الزرار ده.</p>
        )}

        {/* HERMES-FIRST (P0-5): حالة التحديث من هرمس نفسه */}
        {updateCheck ? (
          <div className="mt-3 grid gap-2 rounded-xl border border-sl-line bg-sl-surface2 p-3 sm:grid-cols-2">
            <DataRow label="نسخة هرمس الحالية" value={<span dir="ltr" className="font-mono">{updateCheck.current_version ?? "—"}</span>} />
            <DataRow label="طريقة التثبيت" value={<span dir="ltr" className="font-mono">{updateCheck.install_method ?? "—"}</span>} />
            <DataRow
              label="تحديثات متاحة"
              value={
                <span className="flex items-center gap-2">
                  {updateCheck.update_available ? "متاح" : "أحدث نسخة"}
                  {typeof updateCheck.behind === "number" && updateCheck.behind > 0 ? (
                    <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] font-bold text-amber-300">
                      متأخر بـ {updateCheck.behind} كوميت
                    </span>
                  ) : null}
                </span>
              }
            />
            <DataRow
              label="قابل للتطبيق"
              value={<StatusBadge status={updateCheck.can_apply ? "ok" : "غير متاح"} />}
            />
          </div>
        ) : (
          <p className="mt-3 text-[11px] text-sl-dim">
            فحص هرمس المباشر غير متاح دلوقتي — الزرار «فحص من هرمس» بيقرأ حالة التحديث من هرمس نفسه
            (<span dir="ltr" className="font-mono">GET /api/hermes/update/check</span>).
          </p>
        )}
      </SectionCard>

      {/* لوج التحديث الحي */}
      {log.length ? (
        <SectionCard title="لوج التحديث">
          <div
            className="slim-scroll max-h-72 overflow-y-auto rounded-xl bg-black/40 p-3 font-mono text-[11px] leading-6 text-emerald-200"
            dir="ltr"
            role="log"
            aria-label="لوج تحديث هيرمس"
          >
            {log.map((l, i) => (
              <div key={i} className="whitespace-pre-wrap break-all">{l}</div>
            ))}
            <div ref={logEndRef} />
          </div>
        </SectionCard>
      ) : null}

      {/* حالة النظام */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="الوضع" value={state?.mode === "prod" ? "الإنتاج" : "معاينة"} tone={state?.mode === "prod" ? "good" : "warn"} />
        <StatCard label="الجيتاوي" value={state?.lastRun?.ok ? "أحدث + باتش" : "—"} />
        <StatCard label="دورك" value={user?.role === "superadmin" ? "سوبر أدمن" : "أدمن"} />
        <StatCard label="الباقة" value={user?.plan ?? "free"} />
      </div>

      {/* الحساب + الثيم + الخروج (اتنقلوا هنا بعد شيل الهيدر) */}
      <SectionCard title="الحساب والعرض">
        <div className="grid gap-2 sm:grid-cols-3">
          <Button variant="outline" onClick={toggleTheme} className="h-11 gap-2">
            {theme === "dark" ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            {theme === "dark" ? "الوضع النهاري" : "الوضع الليلي"}
          </Button>
          <Button variant="outline" onClick={() => openOverlay("rpc")} className="h-11 gap-2">
            <Terminal className="h-4 w-4" aria-hidden="true" />
            لوحة الميثودز (RPC)
          </Button>
          <Button variant="outline" onClick={() => void logout()} className="h-11 gap-2 border-red-400/30 text-red-300 hover:bg-red-400/10">
            <LogOut className="h-4 w-4" aria-hidden="true" />
            تسجيل الخروج
          </Button>
        </div>
      </SectionCard>

      <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
        التحديث بيحافظ على ملكية الملفات (selena:selena) وعلى باتشات التوافق — لو الباتش الجديد احتاج توافق
        إضافي هيتسجل تلقائيًا في الـgolden patchset.
      </p>
    </PageFrame>
  );
}
