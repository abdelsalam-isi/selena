// Selena :3100 — /selena/artifacts/[id] (DISPLAY ONLY, candidate).
//
// OWNER DECISION STILL OPEN (Master Plan §7.2 item 6): whether to build
// these surfaces on :3100 at all. This file is a CANDIDATE; do not
// install without the owner's order — deploy is the parent's call.
//
// W39 (a). Detail page: renders one Hermes-produced artifact.
// New route only; no existing page, button, or component is touched.

"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  getArtifact,
  type Artifact,
} from "@/lib/selena/surfaces-client";
import { SurfaceShell } from "@/components/selena/surfaces/surface-shell";
import { ArtifactDetailView } from "@/components/selena/surfaces/artifacts-view";

export default function ArtifactDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!id) {
      setError("هذا المصنوع غير موجود.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    getArtifact(id)
      .then((res) => {
        setArtifact(res);
        setLoading(false);
      })
      .catch(() => {
        setError("تعذّر فتح هذا المصنوع — حاول مرة أخرى.");
        setLoading(false);
      });
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <SurfaceShell title="المصنوع" subtitle="عرض فقط — من إنتاج الوكيل لك.">
      <ArtifactDetailView
        artifact={artifact}
        loading={loading}
        error={error}
        onRetry={load}
      />
    </SurfaceShell>
  );
}
