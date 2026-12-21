// Selena :3100 — /selena/library (G2, Function 12, candidate).
//
// OWNER ORDER 2026-11-11 ~02:36 EET: build the full functions list.
// List page with search + kind filter, wired to listLibrary. New route
// only; no existing page, button, or component is moved, restyled, or
// touched.

"use client";

import { useCallback, useEffect, useState } from "react";
import {
  listLibrary,
  type LibraryEntry,
  type LibraryKind,
} from "@/lib/selena/surfaces-client";
import { SurfaceShell } from "@/components/selena/surfaces/surface-shell";
import { LibraryListView } from "@/components/selena/surfaces/library-view";

export default function LibraryPage() {
  const [items, setItems] = useState<LibraryEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<LibraryKind | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    listLibrary({ q: query || undefined, kind: kind ?? undefined })
      .then((res) => {
        setItems(res.items);
        setLoading(false);
      })
      .catch(() => {
        setError("تعذّر تحميل مكتبتك — حاول مرة أخرى.");
        setLoading(false);
      });
  }, [query, kind]);

  useEffect(() => {
    const t = setTimeout(load, 250); // debounce search typing
    return () => clearTimeout(t);
  }, [load]);

  return (
    <SurfaceShell
      title="المكتبة"
      subtitle="كل ما جمعته — مستندات ووسائط وملفات — في مكان واحد."
    >
      <LibraryListView
        items={items}
        loading={loading}
        error={error}
        onRetry={load}
        query={query}
        onQueryChange={setQuery}
        kind={kind}
        onKindChange={setKind}
      />
    </SurfaceShell>
  );
}
