// ═══════════════════════════════════════════════════════════════════
// صفحة «سيلينا بتعمل إيه؟» (2026-10-07) — سوبر أدمن بس:
// تحرير نص «سيلينا بتعمل إيه؟» اللي بيظهر في نافذة التعريف على
// صفحة الدخول وصفحة الاشتراكات.
// المصدر: Setting(legal.aboutAr) عبر /selena/api/about
//   GET = عام (صفحة الدخول + الاشتراكات) · POST = سوبر أدمن
// ترتيب العرض: الميزات الجديدة تتكتب أول النص (تظهر في التوب).
// HTML مسموح: h3 / p / ul / li / strong / span.bad / span.good
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, FileText, Loader2, Save, ShieldCheck } from "lucide-react";
import { PageFrame } from "./page-kit";
import { useSelena } from "@/lib/selena/store";

const PREVIEW_CSS = `
.about-preview h3{font-size:14px;font-weight:800;margin:14px 0 6px;color:var(--sl-ink)}
.about-preview p{font-size:12.5px;line-height:2;margin:6px 0;color:var(--sl-dim)}
.about-preview ul{margin:6px 18px;padding:0}
.about-preview li{font-size:12.5px;line-height:2;color:var(--sl-dim);list-style:disc}
.about-preview .bad{color:#f87171;font-weight:700}
.about-preview .good{color:#eab308;font-weight:700}
.about-preview strong{color:var(--sl-ink)}
`;

export default function AboutAdminPage() {
  const role = useSelena((s) => s.user?.role);
  const isSuper = role === "superadmin";

  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [preview, setPreview] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/selena/api/about", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { about?: string } | null) => {
        if (!alive) return;
        setText(j?.about ?? "");
        setMsg(j?.about ? null : { kind: "err", text: "تعذّر تحميل النص من السيرفر" });
      })
      .catch(() => {
        if (alive) setMsg({ kind: "err", text: "تعذّر تحميل النص من السيرفر" });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const chars = useMemo(() => text.length, [text]);

  async function save() {
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch("/selena/api/about", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ about: text }),
      });
      const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
      if (r.ok && j?.ok) {
        setMsg({ kind: "ok", text: "اتحفظت ✅ — نافذة «سيلينا بتعمل إيه؟» على صفحة الدخول والاشتراكات بتعرض النص الجديد فورًا" });
        setDirty(false);
      } else {
        setMsg({ kind: "err", text: j?.error?.message ?? `فشل الحفظ (${r.status})` });
      }
    } catch {
      setMsg({ kind: "err", text: "فشل الاتصال بالسيرفر" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageFrame
      title="سيلينا بتعمل إيه؟"
      icon="✨"
      subtitle="النص اللي بيظهر في نافذة «سيلينا بتعمل إيه؟» على صفحة الدخول والاشتراكات — عدّله واحفظه"
      actions={
        <button
          type="button"
          onClick={() => setPreview((v) => !v)}
          className="flex items-center gap-1.5 rounded-full border border-sl-line px-3.5 py-2 text-xs font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
        >
          {preview ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
          {preview ? "تحرير" : "معاينة"}
        </button>
      }
    >
      <style>{PREVIEW_CSS}</style>

      {!isSuper ? (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-300/25 bg-amber-300/5 p-4">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
          <p className="text-sm leading-6 text-amber-200">
            عدّل وانقر «حفظ» — الحفظ للسوبر أدمن بس (الباقي بيقدر يقرا ويشوف المعاينة).
          </p>
        </div>
      ) : null}

      <div className="flex items-start gap-3 rounded-2xl border border-sl-line bg-sl-surface p-4">
        <FileText className="mt-0.5 h-5 w-5 shrink-0 text-violet-300" aria-hidden="true" />
        <p className="text-xs leading-5 text-sl-dim">
          HTML مسموح: <span dir="ltr" className="font-mono">h3 · p · ul · li · strong · span.bad · span.good</span>
          — <span className="font-bold text-red-300">span.bad</span> بيظهر أحمر (تحذير) و
          <span className="font-bold text-yellow-300"> span.good</span> بيظهر دهبي (ميزة).
          النص بيتعرض في نافذة «سيلينا بتعمل إيه؟» على صفحة الدخول وصفحة الاشتراكات — والميزات الجديدة تتكتب أول النص لتظهر في التوب.
        </p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-sl-line bg-sl-surface p-8 text-sm text-sl-dim">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          جارٍ تحميل النص…
        </div>
      ) : preview ? (
        <div className="slim-scroll max-h-[65vh] overflow-y-auto rounded-2xl border border-sl-line bg-sl-surface p-4">
          <div className="about-preview" dangerouslySetInnerHTML={{ __html: text }} />
        </div>
      ) : (
        <textarea
          dir="rtl"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setDirty(true);
          }}
          rows={18}
          spellCheck={false}
          className="slim-scroll w-full resize-y rounded-2xl border border-sl-line bg-sl-surface p-4 text-[13px] leading-7 text-sl-ink outline-none transition-colors focus:border-violet-400/50"
          placeholder="اكتب نص «سيلينا بتعمل إيه؟» هنا… الميزات الجديدة تتكتب أول النص لتظهر في التوب."
        />
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || loading || !isSuper || !text.trim()}
          className="sl-grad-bg flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-extrabold text-white shadow-[0_0_18px_var(--sl-glow)] transition-transform hover:scale-105 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
          حفظ
        </button>
        <span className="text-[11px] text-sl-dim">
          {chars.toLocaleString("ar-EG")} حرف {dirty ? "· تغييرات مش محفوظة ⚠" : ""}
        </span>
        {msg ? (
          <span className={msg.kind === "ok" ? "text-xs font-bold text-emerald-300" : "text-xs font-bold text-red-300"}>
            {msg.text}
          </span>
        ) : null}
      </div>
    </PageFrame>
  );
}
