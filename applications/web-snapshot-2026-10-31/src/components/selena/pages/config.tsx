// ═══════════════════════════════════════════════════════════════════
// صفحة «الإعدادات العامة» 🎛️ — V36-6c: إعادة تموين بمصدرين حقيقيين.
//
//   • المصدر الأساسي: هرمس GET /api/config (web_routers/config_env.py:
//   99 — قاموس الإعدادات الحقيقي: مفاتيح علوية scalar + أقسام متداخلة
//   general/agent/security/voice/…). البطاقات القديمة (صيانة/إصدار/
//   حد رفع) اتشالت — الحقول دي مش موجودة في أي رد حقيقي (الفحص
//   الجنائي V36-5: كانت default وهمي).
//   • المصدر الثانوي: GET /api/admin/system (selena_admin.py:3005 —
//   superadmin-only): وضع التسجيل الحقيقي + لقطة النظام. الأدمن
//   العادي بياخد 403 → «غير متاح (يتطلب مشرفًا عامًا)» بصدق.
// كل القيم معروضة للقراءة بس، والمفاتيح الحساسة (password/secret/
// token/key) مقنّعة في العرض.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo } from "react";
import { Settings2, SlidersHorizontal, ShieldCheck } from "lucide-react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, DataRow, StatusBadge,
  PreviewNote, PageSkeleton, EmptyState, ErrorBanner, usePlatformData,
} from "./page-kit";
import { useSelena } from "@/lib/selena/store";
import { cn } from "@/lib/utils";

// ─── الأشكال ──────────────────────────────────────────────────────
/** GET /api/config — قاموس مسطّح بأقسام متداخلة */
type HermesConfig = Record<string, unknown>;

/** GET /api/admin/system — selena_admin.py:3005 (superadmin-only) */
interface SystemSnapshot {
  health?: Record<string, string>;
  storage?: {
    files_jail?: { files?: number; bytes?: number };
    uploads?: { files?: number; bytes?: number };
    retention_hours?: number;
    retention_enforced?: boolean;
  };
  models?: { default?: string; available?: number };
  skills?: { total?: number; enabled?: number };
  isolation?: { enabled?: boolean; deny_activity_last_24h?: boolean };
  registration?: {
    registration_mode?: string; // open | approval | invite
    allow_registration?: boolean;
    require_email_verification?: boolean;
    registration_paused?: boolean;
  };
}

// ─── تسميات عربية للأقسام المعروفة (الباقي يظهر بالمفتاح نفسه) ────
const SECTION_AR: Record<string, string> = {
  general: "عام", agent: "الوكيل", terminal: "الطرفية", display: "العرض",
  delegation: "التفويض", memory: "الذاكرة", compression: "ضغط السياق",
  security: "الأمان", browser: "المتصفح", voice: "الصوت", tts: "النطق (TTS)",
  stt: "الاستماع (STT)", logging: "السجلات", discord: "ديسكورد",
  auxiliary: "المهام المساعدة", database: "قاعدة البيانات", runtime: "التشغيل",
  session: "الجلسات", providers: "المزوّدون", toolsets: "مجموعات الأدوات",
  fallback_providers: "المزوّدون الاحتياطيون", dashboard: "الداشبورد",
};

const SECRET_KEY_RE = /(password|passwd|secret|token|api_key|apikey|credential|session_key)/i;

// ─── تنسيق القيم بصدق ─────────────────────────────────────────────
function fmtValue(key: string, v: unknown): { text: string; secret?: boolean; ltr?: boolean } {
  if (SECRET_KEY_RE.test(key)) {
    return { text: "•••• (مقنّع)", secret: true };
  }
  if (v === null || v === undefined) return { text: "غير محدد" };
  if (typeof v === "boolean") return { text: v ? "مفعّل" : "متوقف" };
  if (typeof v === "number") return { text: String(v), ltr: true };
  if (typeof v === "string") {
    if (!v) return { text: "فارغ" };
    // النص اللاتيني يعرض dir=ltr
    return { text: v.length > 80 ? `${v.slice(0, 80)}…` : v, ltr: /^[A-Za-z0-9_./:@+-]/.test(v) };
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return { text: "فاضي" };
    const joined = v.slice(0, 8).map(String).join("، ");
    return { text: v.length > 8 ? `${joined}… (+${v.length - 8})` : joined, ltr: v.every((x) => typeof x !== "object") };
  }
  return { text: "كائن متداخل" };
}

function registrationAr(reg: SystemSnapshot["registration"]): { label: string; status: string; tone: "good" | "warn" | "bad" | "default" } {
  if (!reg) return { label: "غير معروف", status: "—", tone: "default" };
  if (reg.registration_paused) {
    return { label: "متوقف مؤقتًا — مفيش تسجيل جديد", status: "متوقف", tone: "bad" };
  }
  const mode = String(reg.registration_mode ?? "").toLowerCase();
  if (mode === "open") return { label: "مفتوح للجميع", status: "مفتوح", tone: "good" };
  if (mode === "approval") return { label: "التسجيل بموافقة الإدارة", status: "بالموافقة", tone: "warn" };
  if (mode === "invite") return { label: "بالدعوات فقط", status: "دعوات", tone: "warn" };
  if (reg.allow_registration === false) return { label: "مقفول — مفيش تسجيل جديد", status: "مقفول", tone: "bad" };
  return { label: "غير معروف", status: "—", tone: "default" };
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function ConfigPage() {
  const user = useSelena((s) => s.user);

  // المصدر الأساسي: إعدادات هرمس الحقيقية (متاحة لكل الموثقين في هرمس —
  // والصفحة نفسها أدمن-جيتد في سيلينا)
  const { data, loading, error, preview, refresh } = usePlatformData<HermesConfig>(
    "dashboard",
    "/api/config",
    "GET"
  );

  // المصدر الثانوي: لقطة النظام (superadmin-only في هرمس)
  const sys = usePlatformData<SystemSnapshot>("dashboard", "/api/admin/system", "GET");
  const sysNeedsSuper = Boolean(sys.error && sys.error.includes("403"));

  // ── تقسيم الإعدادات: علوية scalar + أقسام متداخلة ────────────────
  const { topScalars, sections } = useMemo(() => {
    const out: { topScalars: [string, unknown][]; sections: [string, Record<string, unknown>][] } = {
      topScalars: [],
      sections: [],
    };
    if (!data || typeof data !== "object") return out;
    for (const [k, v] of Object.entries(data)) {
      if (k.startsWith("_")) continue;
      if (v !== null && typeof v === "object" && !Array.isArray(v)) {
        out.sections.push([k, v as Record<string, unknown>]);
      } else {
        out.topScalars.push([k, v]);
      }
    }
    return out;
  }, [data]);

  const totalKeys = useMemo(
    () => topScalars.length + sections.reduce((a, [, sec]) => a + Object.keys(sec).length, 0),
    [topScalars, sections]
  );

  const reg = registrationAr(sys.data?.registration);

  const defaultModel = data?.model != null ? String(data.model) : "";

  return (
    <PageFrame
      title="الإعدادات العامة"
      icon="🎛️"
      subtitle="إعدادات محرك هرمس الحية (للقراءة) + وضع التسجيل من لقطة النظام"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? <ErrorBanner error={`تعذر جلب إعدادات هرمس: ${error}`} onRetry={refresh} /> : null}

      {loading && !data ? (
        <PageSkeleton rows={4} />
      ) : !data ? (
        <EmptyState text="مفيش إعدادات راجعة من الباك-إند — جرّب التحديث." icon="🎛️" />
      ) : (
        <>
          {/* نظرة سريعة — أرقام حقيقية من الرد */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard
              label="وضع التسجيل"
              value={sys.data ? reg.status : "غير متاح"}
              tone={sys.data ? reg.tone : "default"}
              hint={sys.data ? "حسابات جديدة" : "يتطلب مشرفًا عامًا"}
            />
            <StatCard label="أقسام الإعدادات" value={sections.length} hint="من GET /api/config" />
            <StatCard label="إجمالي المفاتيح" value={totalKeys} hint="قيم scalar معروضة" />
            <StatCard
              label="الموديل الافتراضي"
              value={defaultModel ? defaultModel.split("/").pop() ?? "—" : "—"}
              hint={defaultModel || "غير محدد"}
            />
          </div>

          {/* مفاتيح الإعدادات العلوية */}
          <SectionCard
            title="الإعدادات العلوية"
            actions={
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                عرض للقراءة
              </span>
            }
          >
            {topScalars.length === 0 ? (
              <p className="text-xs text-sl-dim">مفيش مفاتيح علوية في الرد.</p>
            ) : (
              <div className="max-h-72 overflow-y-auto slim-scroll">
                {topScalars.map(([k, v]) => {
                  const f = fmtValue(k, v);
                  return (
                    <DataRow
                      key={k}
                      label={<span dir="ltr" className="font-mono text-[11px]">{k}</span>}
                      value={
                        <span dir={f.ltr ? "ltr" : "auto"} className={cn("text-[11px]", f.secret ? "text-sl-dim" : "text-sl-ink", f.ltr && "font-mono")}>
                          {f.text}
                        </span>
                      }
                    />
                  );
                })}
              </div>
            )}
          </SectionCard>

          {/* وضع التسجيل — من لقطة النظام (superadmin) */}
          <SectionCard title="وضع التسجيل (registration)">
            {sys.loading && !sys.data ? (
              <p className="text-xs text-sl-dim">بيجيب لقطة النظام…</p>
            ) : sysNeedsSuper ? (
              <p className="flex items-start gap-2 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4 text-xs font-bold leading-6 text-amber-200">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                غير متاح (يتطلب مشرفًا عامًا) — وضع التسجيل بيتقرا من GET /api/admin/system
                وهو superadmin-only في هرمس.
                {user?.role === "admin" ? " صلاحيتك الحالية أدمن." : ""}
              </p>
            ) : sys.error ? (
              <ErrorBanner error={`تعذر جلب لقطة النظام: ${sys.error}`} onRetry={sys.refresh} />
            ) : sys.data?.registration ? (
              <>
                <DataRow
                  label="وضع التسجيل"
                  value={
                    <span className="flex items-center gap-2">
                      {reg.label}
                      <StatusBadge status={reg.status} />
                    </span>
                  }
                />
                <DataRow
                  label="قبول حسابات جديدة"
                  value={
                    <span className="flex items-center gap-2">
                      <StatusBadge status={sys.data.registration.allow_registration !== false ? "ok" : "مقفول"} />
                      <span className="text-[11px] text-sl-dim">
                        {sys.data.registration.allow_registration !== false ? "مسموح" : "ممنوع"}
                      </span>
                    </span>
                  }
                />
                <DataRow
                  label="تأكيد البريد الإلكتروني"
                  value={
                    <span className="flex items-center gap-2">
                      <StatusBadge status={sys.data.registration.require_email_verification ? "مفعّل" : "متوقف"} />
                    </span>
                  }
                />
                {sys.data.registration.registration_paused ? (
                  <div className="mt-2 flex items-start gap-3 rounded-2xl border border-amber-300/30 bg-amber-300/10 p-4">
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
                    <p className="text-xs leading-6 text-amber-200">
                      <strong>التسجيل متوقف مؤقتًا</strong> — الحسابات الجديدة مش بتتقبل دلوقتي.
                      التغيير بيتم من أدوات الباك-إند المخصصة.
                    </p>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-xs text-sl-dim">مفيش بيانات تسجيل في لقطة النظام.</p>
            )}
          </SectionCard>

          {/* لقطة النظام (superadmin) — إضافات حقيقية عند توفرها */}
          {sys.data && !sysNeedsSuper ? (
            <SectionCard title="لقطة النظام (superadmin)">
              {sys.data.skills?.total != null ? (
                <DataRow
                  label="المهارات المثبتة"
                  value={<span className="tabular-nums">{Number(sys.data.skills.total ?? 0)}</span>}
                />
              ) : null}
              {sys.data.models?.available != null ? (
                <DataRow
                  label="موديلات نشطة"
                  value={<span className="tabular-nums">{Number(sys.data.models.available ?? 0)}</span>}
                />
              ) : null}
              {sys.data.storage?.files_jail?.bytes != null ? (
                <DataRow
                  label="مساحة الملفات المحجورة"
                  value={
                    <span className="text-[11px] text-sl-dim">
                      {Number(sys.data.storage.files_jail.files ?? 0)} ملف
                    </span>
                  }
                />
              ) : null}
              {sys.data.health ? (
                <DataRow
                  label="خدمات النظام"
                  value={
                    <span className="flex flex-wrap justify-end gap-1.5">
                      {Object.entries(sys.data.health).slice(0, 6).map(([svc, state]) => (
                        <span
                          key={svc}
                          dir="ltr"
                          title={`${svc}: ${state}`}
                          className={cn(
                            "rounded-full px-2 py-0.5 font-mono text-[10px] font-bold",
                            state === "active" ? "bg-emerald-400/15 text-emerald-300" : "bg-amber-400/15 text-amber-300"
                          )}
                        >
                          {svc}
                        </span>
                      ))}
                    </span>
                  }
                />
              ) : null}
            </SectionCard>
          ) : null}

          {/* أقسام الإعدادات المتداخلة — كما هي على السيرفر */}
          {sections.map(([key, sec]) => {
            const entries = Object.entries(sec);
            return (
              <SectionCard key={key} title={SECTION_AR[key] ?? key}>
                {entries.length === 0 ? (
                  <p className="text-xs text-sl-dim">القسم فاضي.</p>
                ) : (
                  <div className="max-h-72 overflow-y-auto slim-scroll">
                    {entries.map(([k, v]) => {
                      const f = fmtValue(k, v);
                      return (
                        <DataRow
                          key={k}
                          label={<span dir="ltr" className="font-mono text-[11px]">{k}</span>}
                          value={
                            <span dir={f.ltr ? "ltr" : "auto"} className={cn("text-[11px]", f.secret ? "text-sl-dim" : "text-sl-ink", f.ltr && "font-mono")}>
                              {f.text}
                            </span>
                          }
                        />
                      );
                    })}
                  </div>
                )}
              </SectionCard>
            );
          })}

          <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <Settings2 className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            الصفحة دي <strong className="text-sl-ink">للقراءة</strong> — بتعرض إعدادات محرك هرمس
            الحية من <span dir="ltr" className="font-mono">GET /api/config</span> ووضع التسجيل من
            <span dir="ltr" className="font-mono"> GET /api/admin/system</span>. المفاتيح الحساسة
            مقنّعة، وبيانات لقطة النظام متاحة للسوبر أدمن بس. أي تعديل بيتم من أدوات الباك-إند
            المخصصة للإعدادات.
          </p>
        </>
      )}
    </PageFrame>
  );
}


