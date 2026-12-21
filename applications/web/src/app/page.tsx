// ═══════════════════════════════════════════════════════════════════
// سيلينا — الصفحة الرئيسية (عميل): إقلاع (مصادقة + موديلات + محادثات
// + إعدادات + قدرات) ثم هيكل التطبيق الكامل
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";

// Phase 0 (selena-webapp-merge): the Webapp shell, client-only, behind the
// candidate-only ?webapp=1 flag. NEVER a live user-facing flag.
const WebappMount = dynamic(() => import("@/webapp/mount"), { ssr: false });
import { useSelena } from "@/lib/selena/store";
import { AppShell } from "@/components/selena/app-shell";

function BootSplash({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-6 bg-sl-bg">
      {/* تميمة سيلينا تلوّح — فيديو بدل الشعار الثابت في شاشة التحميل */}
      <div className="sl-breathe h-36 w-36 overflow-hidden rounded-3xl shadow-[0_0_44px_var(--sl-glow)] select-none">
        <video
          src="/brand/mascot-waving.mp4"
          poster="/brand/mascot-waving-poster.jpg"
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          aria-label="تميمة سيلينا"
          className="h-full w-full object-cover"
        />
      </div>
      <div className="flex flex-col items-center gap-3">
        <p className="sl-grad-text text-xl font-extrabold">سيلينا</p>
        <p className="font-mono text-[10px] tracking-[0.35em] text-sl-dim" dir="ltr">FYG · FIND YOUR GREATNESS</p>
        <p className="text-sm font-bold text-[#DDB33F]">أوجد عظمتك</p>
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
  // C21-GATE (2026-11-09): Starmap is SUPERADMIN-only. The graph is the
  // owner's single graph (no per-user profile: /api/auth/me profile=None,
  // untagged requests resolve to the primary profile) — a normal user
  // opening #/starmap would see the owner's memory map. Per-user Starmap
  // needs the per-user memory-isolation work first (owner 2026-11-06).
  const user = useSelena((s) => s.user);
  const isSuperAdmin = user?.role === "superadmin";
  // Candidate-only flag: ?webapp=1 mounts the Webapp shell instead of Selena's
  // AppShell. Read in an effect (no useSearchParams/Suspense) and only honoured
  // after Selena's auth gate has passed (booted).
  const [webappFlag, setWebappFlag] = useState(false);
  // C21 (2026-11-09): #/starmap mounts the Webapp shell (which owns the
  // Starmap route) even without ?webapp=1. STICKY: once set it never
  // unsets for the page-load lifetime — WebappMount's module-level
  // createRoot leaves an empty #webapp-root if unmounted then re-mounted.
  const [starmapHash, setStarmapHash] = useState(false);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    const checkStarmapHash = () => {
      try {
        if (window.location.hash.startsWith("#/starmap")) setStarmapHash(true);
      } catch {
        /* ignore */
      }
    };
    checkStarmapHash();
    window.addEventListener("hashchange", checkStarmapHash);
    return () => window.removeEventListener("hashchange", checkStarmapHash);
  }, []);

  useEffect(() => {
    try {
      setWebappFlag(new URLSearchParams(window.location.search).get("webapp") === "1");
    } catch {
      setWebappFlag(false);
    }
  }, []);

  if (booted && (webappFlag || (starmapHash && isSuperAdmin))) return <WebappMount />;
  if (booted) return <AppShell />;
  // FIXES-8-9 (boot): previously a boot failure left only the splash
  // forever. Now the failure message + retry are shown instead.
  if (bootError) return <BootSplash error={bootError} onRetry={() => void boot()} />;
  return <BootSplash />;
}
