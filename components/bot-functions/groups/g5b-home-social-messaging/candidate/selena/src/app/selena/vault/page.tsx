// Selena :3100 — /selena/vault (CANDIDATE; do not install without an
// owner order — deploy is the parent's call).
//
// User-facing password vault: zero-knowledge, client-side encryption.
// New route only; no existing page, button, or component is moved,
// restyled, or touched.

"use client";

import { VaultView } from "@/components/selena/vault/vault-view";

export default function VaultPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 flex flex-col gap-4">
      <header>
        <h1 className="text-2xl font-bold">الخزنة</h1>
        <p className="text-sm opacity-70">
          كلمات مرورك وملاحظاتك الآمنة — مشفّرة على جهازك، ولا يستطيع
          أحد قراءتها من الخادم.
        </p>
      </header>
      <VaultView />
    </main>
  );
}
