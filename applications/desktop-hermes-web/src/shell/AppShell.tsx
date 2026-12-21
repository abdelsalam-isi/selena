import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Outlet, useLocation } from "react-router-dom";

import { PAGES } from "../lib/pages";
import { useUiStore } from "../state/uiStore";
import { CommandPalette } from "./CommandPalette";
import { RightRail } from "./RightRail";
import { Sidebar } from "./Sidebar";
import { StatusBar } from "./StatusBar";
import { TitleBar } from "./TitleBar";

// AppShell — the literal Desktop placement (PLAN.md §8):
// TitleBar top, left Sidebar, centre workspace with tabs, right rail,
// StatusBar bottom, CommandPalette as an overlay layer.
// Workspace tab strip shows the active page as its tab.
export function AppShell() {
  const location = useLocation();
  const { t } = useTranslation();
  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen);
  const paletteOpen = useUiStore((s) => s.paletteOpen);
  const activePage = PAGES.find((page) => page.path === location.pathname);
  const tabLabel = activePage ? t(activePage.titleKey) : location.pathname;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(!paletteOpen);
      }
      if (event.key === "Escape" && paletteOpen) setPaletteOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paletteOpen, setPaletteOpen]);

  return (
    <div className="flex h-full flex-col bg-surface text-text">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="shell-panel flex h-9 shrink-0 items-center gap-1 border-b px-2">
            <span className="rounded-md bg-surface-hover px-3 py-1 text-small font-semibold text-gold-light">
              {tabLabel}
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <Outlet />
          </div>
        </main>
        <RightRail />
      </div>
      <StatusBar />
      <CommandPalette />
    </div>
  );
}
