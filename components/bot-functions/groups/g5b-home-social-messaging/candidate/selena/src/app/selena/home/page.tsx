// Selena :3100 — /selena/home (CANDIDATE; do not install without an
// owner order — deploy is the parent's call).
//
// Smart home: per-user Home Assistant pairing + device control.
// New route only; no existing page, button, or component is moved,
// restyled, or touched.

"use client";

import { HomeView } from "@/components/selena/home/home-view";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 flex flex-col gap-4">
      <header>
        <h1 className="text-2xl font-bold">المنزل الذكي</h1>
        <p className="text-sm opacity-70">
          أجهزتك وكاميراتك — مربوطة بحسابك وحدك.
        </p>
      </header>
      <HomeView />
    </main>
  );
}
