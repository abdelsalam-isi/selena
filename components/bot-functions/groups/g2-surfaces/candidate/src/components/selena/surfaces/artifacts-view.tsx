// Selena :3100 — Artifacts surface views (DISPLAY ONLY, candidate).
//
// OWNER DECISION STILL OPEN (Master Plan §7.2 item 6): whether to build
// these surfaces on :3100 at all. This file is a CANDIDATE; do not
// install without the owner's order — deploy is the parent's call.
//
// W39 (a). Renders a Hermes-produced artifact in the Selena webapp.
// Pure presentation: the components take data as props and render it;
// they never fetch, never call Hermes, never touch the filesystem.
// The list/detail data comes from surfaces-client (platform.call).
//
// Rendering rules per kind (CONTRACTS.md §3):
// - text / markdown: rendered as plain text (no HTML interpretation).
// - image: <img> from the Hermes-served content_url (own workspace only).
// - file: download link to the Hermes-served content_url.
// - html: sandboxed <iframe sandbox=""> — scripts blocked by the browser.

"use client";

import Link from "next/link";
import type { Artifact, ArtifactSummary } from "@/lib/selena/surfaces-client";
import {
  SurfaceCard,
  SurfaceEmpty,
  SurfaceError,
  SurfaceLoading,
  StatusPill,
  formatSurfaceDate,
} from "./surface-shell";

const KIND_LABEL: Record<ArtifactSummary["kind"], string> = {
  text: "نص",
  markdown: "مستند",
  image: "صورة",
  file: "ملف",
  html: "صفحة",
};

export function ArtifactsListView({
  items,
  loading,
  error,
  onRetry,
}: {
  items: ArtifactSummary[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (loading) return <SurfaceLoading label="جارٍ تحميل مصنوعاتك…" />;
  if (error) return <SurfaceError text={error} onRetry={onRetry} />;
  if (!items || items.length === 0) {
    return (
      <SurfaceEmpty text="لا توجد مصنوعات بعد — الملفات التي يبنيها الوكيل لك تظهر هنا." />
    );
  }
  return (
    <ul className="flex flex-col gap-3">
      {items.map((item) => (
        <li key={item.id}>
          <Link
            href={`/selena/artifacts/${encodeURIComponent(item.id)}`}
            className="block"
          >
            <SurfaceCard>
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-base font-bold">{item.title}</h2>
                <StatusPill label={KIND_LABEL[item.kind]} tone="gold" />
              </div>
              <p className="mt-2 text-sm opacity-70">{item.summary}</p>
              <p className="mt-3 text-xs opacity-50">
                {formatSurfaceDate(item.created_at)}
              </p>
            </SurfaceCard>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function ArtifactDetailView({
  artifact,
  loading,
  error,
  onRetry,
}: {
  artifact: Artifact | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (loading) return <SurfaceLoading label="جارٍ فتح المصنوع…" />;
  if (error) return <SurfaceError text={error} onRetry={onRetry} />;
  if (!artifact) {
    return <SurfaceEmpty text="هذا المصنوع غير موجود." />;
  }
  return (
    <article className="flex flex-col gap-4">
      <SurfaceCard>
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold">{artifact.title}</h2>
          <StatusPill label={KIND_LABEL[artifact.kind]} tone="gold" />
        </div>
        <p className="mt-2 text-sm opacity-70">{artifact.summary}</p>
        <p className="mt-3 text-xs opacity-50">
          {formatSurfaceDate(artifact.created_at)}
        </p>
      </SurfaceCard>

      {(artifact.kind === "text" || artifact.kind === "markdown") &&
      artifact.content_text !== null ? (
        <SurfaceCard>
          <pre
            dir="auto"
            className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed"
          >
            {artifact.content_text}
          </pre>
        </SurfaceCard>
      ) : null}

      {artifact.kind === "image" && artifact.content_url ? (
        <SurfaceCard>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={artifact.content_url}
            alt={artifact.title}
            className="w-full rounded-2xl"
          />
        </SurfaceCard>
      ) : null}

      {artifact.kind === "file" && artifact.content_url ? (
        <SurfaceCard>
          <a
            href={artifact.content_url}
            download
            className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-4 py-2 text-sm font-bold text-amber-300"
          >
            تنزيل الملف
          </a>
        </SurfaceCard>
      ) : null}

      {artifact.kind === "html" && artifact.content_url ? (
        <iframe
          src={artifact.content_url}
          sandbox=""
          title={artifact.title}
          className="h-[70vh] w-full rounded-2xl border"
        />
      ) : null}
    </article>
  );
}
