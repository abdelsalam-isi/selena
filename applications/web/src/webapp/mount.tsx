// Phase 0 (selena-webapp-merge) — mounts the Hermes Webapp shell inside
// Selena's page, behind the candidate-only ?webapp=1 flag.
//
// The Webapp boot sequence (entry.ts: hydrate shared UI prefs, then
// dynamically import main.tsx) runs here, scoped to the Webapp subtree, and
// only after Selena's auth gate has passed (page.tsx renders this component
// only when booted). main.tsx renders the Webapp into #webapp-root with its
// own createRoot; this div is the only host Selena provides.
//
// The bridge bootstrap marker is the same one Hermes' own web server injects
// into its Webapp page (window.__HERMES_AUTH_REQUIRED__): this page IS served
// to an authenticated user behind Selena's proxy gate, so the marker is true
// here. It only lets the browser bridge install; it grants no session and
// invents no auth mechanism. Gateway transport is NOT rewired in Phase 0 —
// that is Phase 1's job — so the shell boots into its not-connected state
// until then.
"use client";

import { useEffect, useState } from "react";

export default function WebappMount() {
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (window as unknown as Record<string, unknown>).__HERMES_AUTH_REQUIRED__ = true;
    // Phase 1 (selena-webapp-merge): Selena-hosted — the bridge never names
    // a profile on the wire; the dashboard scopes to the live session.
    (window as unknown as Record<string, unknown>).__SELENA_HOSTED__ = true;
    void import("./entry").catch((err: unknown) => {
      if (!cancelled) setFailed(err instanceof Error ? err.message : String(err));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (failed) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-sl-bg px-6 text-center">
        <p className="text-lg font-bold text-sl-ink">تعذّر فتح واجهة الويب آب</p>
        <p className="text-sm text-sl-dim">حاول تحديث الصفحة، ولو استمرت المشكلة ارجع للواجهة العادية.</p>
        <button
          type="button"
          onClick={() => {
            window.location.search = "";
          }}
          className="rounded-full bg-white px-5 py-2 text-sm font-bold text-black"
        >
          الرجوع لسيلينا
        </button>
      </div>
    );
  }

  // Definite height (not min-height): the shell's h-full/flex-1 chains
  // resolve against this div, and with only a minimum height they
  // collapse to zero — the shell mounted but painted blank (Phase 1
  // layout probe: 0-height containers, content at negative y).
  // overflow-hidden: the shell manages its own scroll areas; the page
  // itself must not scroll.
  return <div id="webapp-root" className="h-[100dvh] w-full overflow-hidden" />;
}
