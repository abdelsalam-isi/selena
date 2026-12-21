// Selena :3100 — /selena/ideas (G2 completed, candidate).
//
// OWNER ORDER 2026-11-11 ~02:36 EET: build the full functions list —
// the earlier "build-or-not" decision is answered. This page now wires
// the build button: tapping it calls POST /v1/surfaces/ideas/{id}/build
// (G2 Hermes endpoint) and reloads the list so the new status / artifact
// link appears. If Hermes answers 403 approval_required (Sentinel
// channel not yet wired), the page shows plain Arabic, never a code.
// Fix-round: it also wires accept (POST .../accept) and re-propose
// (POST .../re-propose), so the full Ideas state machine is reachable
// from the UI. New route only; no existing page, button, or component
// is moved, restyled, or touched.

"use client";

import { useCallback, useEffect, useState } from "react";
import {
  acceptIdea,
  buildIdea,
  listIdeas,
  reProposeIdea,
  SurfacesError,
  type IdeaItem,
} from "@/lib/selena/surfaces-client";
import { SurfaceShell } from "@/components/selena/surfaces/surface-shell";
import { IdeasListView } from "@/components/selena/surfaces/ideas-view";

export default function IdeasPage() {
  const [items, setItems] = useState<IdeaItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [buildingId, setBuildingId] = useState<string | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    listIdeas()
      .then((res) => {
        setItems(res.items);
        setLoading(false);
      })
      .catch(() => {
        setError("تعذّر تحميل الأفكار — حاول مرة أخرى.");
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const onBuild = useCallback(
    (id: string) => {
      setBuildingId(id);
      setBuildError(null);
      buildIdea(id)
        .then(() => {
          setBuildingId(null);
          load();
        })
        .catch((err: unknown) => {
          setBuildingId(null);
          if (err instanceof SurfacesError && err.code === "approval_required") {
            setBuildError("بناء الأفكار يحتاج موافقة أولاً — سيُتاح قريباً.");
          } else {
            setBuildError("تعذّر بناء الفكرة — حاول مرة أخرى.");
          }
        });
    },
    [load],
  );

  const onAccept = useCallback(
    (id: string) => {
      setActionId(id);
      setActionError(null);
      acceptIdea(id)
        .then(() => {
          setActionId(null);
          load();
        })
        .catch(() => {
          setActionError("تعذّر قبول الفكرة — حاول مرة أخرى.");
        });
    },
    [load],
  );

  const onRePropose = useCallback(
    (id: string) => {
      setActionId(id);
      setActionError(null);
      reProposeIdea(id)
        .then(() => {
          setActionId(null);
          load();
        })
        .catch(() => {
          setActionError("تعذّر إعادة اقتراح الفكرة — حاول مرة أخرى.");
        });
    },
    [load],
  );

  return (
    <SurfaceShell
      title="أفكار"
      subtitle="اقتراحات الوكيل لك — وحالتها، من الاقتراح حتى البناء."
    >
      <IdeasListView
        items={items}
        loading={loading}
        error={error}
        onRetry={load}
        onBuild={onBuild}
        buildingId={buildingId}
        buildError={buildError}
        onAccept={onAccept}
        onRePropose={onRePropose}
        actionId={actionId}
        actionError={actionError}
      />
    </SurfaceShell>
  );
}
