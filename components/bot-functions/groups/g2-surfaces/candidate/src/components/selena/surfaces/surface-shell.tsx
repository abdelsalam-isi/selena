// Selena :3100 — shared shell for the Surfaces pages (DISPLAY ONLY).
//
// OWNER DECISION STILL OPEN (Master Plan §7.2 item 6): whether to build
// these surfaces on :3100 at all. This file is a CANDIDATE; do not
// install without the owner's order — deploy is the parent's call.
//
// W39. Pure presentation: header + loading / empty / error states.
// Styling follows the standing UI rules: soft corners only
// (rounded-2xl / rounded-full, never sharp), gold accent tokens matching
// page-kit (amber-400), plain Arabic user-facing strings, NO technical
// details on any user-facing surface. Only the `bg-card` token inherits
// the app theme; the other tokens used here (`border-white/10`,
// `bg-white/5`, `text-amber-300`, `text-emerald-300`) are dark-assumed
// and match page-kit's own existing dark-first convention — full
// light-theme support is unproven, and the light-default question is
// owed from the owner (see REPORT §2.7). The shell does NOT change the
// app theme and does NOT touch the chatbot interface, the compose box,
// or any existing button — these are new pages only, so no existing
// component moves.

"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export function SurfaceShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6" dir="rtl">
      <header className="mb-5">
        <Link
          href="/"
          className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-amber-300"
        >
          ← العودة إلى المحادثة
        </Link>
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="mt-1 text-sm opacity-70">{subtitle}</p>
      </header>
      {children}
    </main>
  );
}

export function SurfaceLoading({ label }: { label: string }) {
  return (
    <div
      className="rounded-2xl border p-6 text-center text-sm opacity-70"
      role="status"
    >
      {label}
    </div>
  );
}

export function SurfaceEmpty({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border p-6 text-center text-sm opacity-70">
      {text}
    </div>
  );
}

export function SurfaceError({
  text,
  onRetry,
}: {
  text: string;
  onRetry: () => void;
}) {
  return (
    <div className="rounded-2xl border p-6 text-center" role="alert">
      <p className="text-sm">{text}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-full border border-amber-400/30 bg-amber-400/10 px-4 py-2 text-sm font-bold text-amber-300"
      >
        حاول مرة أخرى
      </button>
    </div>
  );
}

export function SurfaceCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border bg-card p-4 shadow-sm",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Gold status pill — same amber tokens page-kit uses. */
export function StatusPill({
  label,
  tone,
}: {
  label: string;
  tone: "gold" | "muted" | "done";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold",
        tone === "gold" && "border-amber-400/30 bg-amber-400/10 text-amber-300",
        tone === "muted" && "border-white/10 bg-white/5 opacity-70",
        tone === "done" && "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
      )}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          tone === "gold" && "bg-amber-400",
          tone === "muted" && "bg-white/40",
          tone === "done" && "bg-emerald-400",
        )}
        aria-hidden="true"
      />
      {label}
    </span>
  );
}

/** Short date, Arabic locale; falls back to the raw value if unparsable. */
export function formatSurfaceDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("ar-EG", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
