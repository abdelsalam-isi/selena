import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { PAGES } from "../lib/pages";
import { useUiStore } from "../state/uiStore";

// Command palette — Cmd/Ctrl+K overlay, not a page (PLAN.md §2.21).
// Go-to entries for all 22 pages + "Spawn tree" (name only — content
// undocumented, PLAN.md C2) + actions. No fake session results.
export function CommandPalette() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const paletteOpen = useUiStore((s) => s.paletteOpen);
  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen);
  const [query, setQuery] = useState("");

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return PAGES;
    return PAGES.filter((page) => t(page.titleKey).toLowerCase().includes(q));
  }, [query, t]);

  if (!paletteOpen) return null;

  const go = (path: string) => {
    setPaletteOpen(false);
    setQuery("");
    navigate(path);
  };

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-start justify-center bg-obsidian/70 pt-24"
      onClick={() => setPaletteOpen(false)}
      role="presentation"
    >
      <div
        className="shell-panel-raised w-full max-w-xl rounded-xl border shadow-lg"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-label={t("palette.placeholder")}
      >
        <input
          autoFocus
          className="w-full border-b border-border bg-transparent px-4 py-3 text-body text-text outline-none placeholder:text-text-faint"
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("palette.placeholder")}
          type="text"
          value={query}
        />
        <div className="max-h-80 overflow-y-auto p-2">
          <p className="px-2 py-1 text-caption font-semibold tracking-wide text-text-faint uppercase">
            {t("palette.goTo")}
          </p>
          {results.length === 0 ? (
            <p className="px-2 py-3 text-small text-text-muted">{t("palette.empty")}</p>
          ) : (
            results.map((page) => (
              <button
                className="nav-row"
                key={page.path}
                onClick={() => go(page.path)}
                type="button"
              >
                {t(page.titleKey)}
              </button>
            ))
          )}
          <p className="mt-2 px-2 py-1 text-caption text-text-faint">{t("palette.spawnTree")}</p>
        </div>
      </div>
    </div>
  );
}
