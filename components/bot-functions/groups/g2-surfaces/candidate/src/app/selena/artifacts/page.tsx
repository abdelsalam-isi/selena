// Selena :3100 — /selena/artifacts (DISPLAY ONLY, candidate).
//
// OWNER DECISION STILL OPEN (Master Plan §7.2 item 6): whether to build
// these surfaces on :3100 at all. This file is a CANDIDATE; do not
// install without the owner's order — deploy is the parent's call.
//
// W39 (a). List page. Fetches the caller's own artifacts through
// surfaces-client (existing platform.call channel — no new backend code
// in the web tree). New route only; no existing page, button, or
// component is moved, restyled, or touched.

"use client";

import { useCallback, useEffect, useState } from "react";
import {
  listArtifacts,
  type ArtifactSummary,
} from "@/lib/selena/surfaces-client";
import { SurfaceShell } from "@/components/selena/surfaces/surface-shell";
import { ArtifactsListView } from "@/components/selena/surfaces/artifacts-view";

export default function ArtifactsPage() {
  const [items, setItems] = useState<ArtifactSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    listArtifacts()
      .then((res) => {
        setItems(res.items);
        setLoading(false);
      })
      .catch(() => {
        // Plain Arabic, no technical details on a user-facing surface.
        setError("تعذّر تحميل مصنوعاتك — حاول مرة أخرى.");
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <SurfaceShell
      title="مصنوعاتي"
      subtitle="الملفات والصفحات والصور التي بناها الوكيل لك."
    >
      <ArtifactsListView
        items={items}
        loading={loading}
        error={error}
        onRetry={load}
      />
    </SurfaceShell>
  );
}
