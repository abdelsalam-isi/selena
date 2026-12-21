// ═══════════════════════════════════════════════════════════════════
// سيلينا — الصفحة الرئيسية (عميل): إقلاع (مصادقة + موديلات + محادثات
// + إعدادات + قدرات) ثم هيكل التطبيق الكامل
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect } from "react";
import { useSelena } from "@/lib/selena/store";
import { AppShell } from "@/components/selena/app-shell";

function BootSplash({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-6 bg-sl-bg">
      {/* v25 — هوية سيلينا: العلامة الذهبية على أوبسيديان (SVG حاد) */}
      <img
        src="/brand/logo-gold-on-obsidian.svg"
        alt="شعار سيلينا"
        width={112}
        height={112}
        fetchPriority="high"
        className="sl-breathe h-28 w-28 rounded-3xl shadow-[0_0_44px_var(--sl-glow)] select-none"
      />
      <div className="flex flex-col items-center gap-3">
        {/* الوردمارك الرسمي SELENA — مسارات فيكتور */}
        <img
          src="/brand/wordmark-gold-transparent.svg"
          alt="SELENA"
          height={36}
          className="h-9 w-auto select-none"
        />
        <p className="sl-grad-text text-xl font-extrabold">سيلينا</p>
        <p className="font-mono text-[10px] tracking-[0.35em] text-sl-dim" dir="ltr">AI BEYOND LIMITS</p>
      </div>
      {error ? (
        <div className="flex flex-col items-center gap-3 px-6 text-center">
          <p className="text-sm text-sl-dim">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-full bg-white px-5 py-2 text-sm font-bold text-black"
          >
            إعادة المحاولة
          </button>
        </div>
      ) : (
        <span className="sl-shimmer h-1.5 w-40 rounded-full" aria-label="جاري التحميل" />
      )}
    </div>
  );
}

export default function SelenaPage() {
  const booted = useSelena((s) => s.booted);
  const bootError = useSelena((s) => s.bootError);
  const boot = useSelena((s) => s.boot);

  useEffect(() => {
    void boot();
  }, [boot]);

  if (booted) return <AppShell />;
  // FIXES-8-9 (boot): previously a boot failure left only the splash
  // forever. Now the failure message + retry are shown instead.
  if (bootError) return <BootSplash error={bootError} onRetry={() => void boot()} />;
  return <BootSplash />;
}
