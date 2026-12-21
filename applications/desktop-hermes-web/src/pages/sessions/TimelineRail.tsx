// Timeline rail — Desktop right-of-chat rail (PLAN.md §2.1): one row per
// turn, newest last, with a "now" marker. Purely presentational: entries
// come from the loaded session messages, nothing is invented.
import { useState } from "react";
import { useTranslation } from "react-i18next";

export interface TimelineEntry {
  id: string;
  label: string;
  role: "assistant" | "user";
  time?: string;
}

export function TimelineRail({ entries }: { entries: TimelineEntry[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  return (
    <aside
      aria-label={t("sessions.timeline")}
      className="w-44 shrink-0 border-s border-border ps-3"
    >
      <button
        aria-expanded={open}
        className="flex w-full items-center justify-between py-2 text-caption font-semibold tracking-wide text-gold"
        onClick={() => setOpen(!open)}
        type="button"
      >
        {t("sessions.timeline")}
        <span aria-hidden="true">{open ? "▾" : "▸"}</span>
      </button>
      {open ? (
        entries.length === 0 ? (
          <p className="text-small text-text-faint">{t("sessions.timelineEmpty")}</p>
        ) : (
          <ol className="space-y-2 border-s border-border ps-3">
            {entries.map((entry) => (
              <li key={entry.id} className="relative text-small">
                <span
                  aria-hidden="true"
                  className={`absolute -start-[19px] top-1 h-2 w-2 rounded-full ${
                    entry.role === "user" ? "bg-gold" : "bg-success"
                  }`}
                />
                <span className="block truncate text-text-muted">{entry.label}</span>
                {entry.time ? <span className="text-caption text-text-faint">{entry.time}</span> : null}
              </li>
            ))}
            <li className="text-caption font-semibold text-gold">● now</li>
          </ol>
        )
      ) : null}
    </aside>
  );
}
