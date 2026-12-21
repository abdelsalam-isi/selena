// Selena :3100 — /selena/feed (G2 completed, candidate).
//
// OWNER ORDER 2026-11-11 ~02:36 EET: build the full functions list.
// G2 addition: tapping an unread item marks it read (POST
// /v1/surfaces/feed/{id}/read); the list updates in place. New route
// only; no existing page, button, or component is moved, restyled, or
// touched.

"use client";

import { useCallback, useEffect, useState } from "react";
import {
  listFeed,
  markFeedRead,
  type FeedItem,
} from "@/lib/selena/surfaces-client";
import { SurfaceShell } from "@/components/selena/surfaces/surface-shell";
import { FeedListView } from "@/components/selena/surfaces/feed-view";

export default function FeedPage() {
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    listFeed()
      .then((res) => {
        setItems(res.items);
        setLoading(false);
      })
      .catch(() => {
        setError("تعذّر تحميل آخر الأخبار — حاول مرة أخرى.");
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const onMarkRead = useCallback((id: string) => {
    markFeedRead(id, true)
      .then((updated) => {
        setItems((prev) =>
          prev === null
            ? prev
            : prev.map((it) => (it.id === id ? updated : it)),
        );
      })
      .catch(() => {
        // Read state is a nicety, not the content: stay silent on failure.
      });
  }, []);

  return (
    <SurfaceShell
      title="آخر الأخبار"
      subtitle="ملخصات وتنبيهات الوكيل لك — كل جديد في مكان واحد."
    >
      <FeedListView
        items={items}
        loading={loading}
        error={error}
        onRetry={load}
        onMarkRead={onMarkRead}
      />
    </SurfaceShell>
  );
}
