import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { useUiStore } from "../state/uiStore";
import { LayoutMenu } from "./Layouts";

// TitleBar — top of the window, same order as Desktop (PLAN.md §8):
// Settings button + layout editor + HUD button.
export function TitleBar() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const paletteOpen = useUiStore((s) => s.paletteOpen);
  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen);

  return (
    <header className="shell-panel flex h-10 shrink-0 items-center justify-between border-b px-2">
      <div className="flex items-center gap-1">
        <span className="font-display px-2 text-small font-bold tracking-widest text-gold">
          SELENA
        </span>
        <span className="text-caption text-text-faint">· Hermes Desktop Web</span>
      </div>
      <div className="flex items-center gap-1">
        <button
          aria-label={t("palette.placeholder")}
          className="ghost-button border-0 px-2 py-1 text-small text-text-muted"
          onClick={() => setPaletteOpen(!paletteOpen)}
          type="button"
        >
          ⌘K
        </button>
        <button
          aria-label={t("shell.settingsTitle")}
          className="icon-button"
          onClick={() => navigate("/settings")}
          title={t("shell.settingsTitle")}
          type="button"
        >
          ⚙
        </button>
        <LayoutMenu />
        <button
          aria-label={t("shell.hudTitle")}
          className="icon-button"
          disabled
          title={`${t("shell.hudTitle")} — ${t("shell.hudDesktopOnly")}`}
          type="button"
        >
          ◐ <span className="sr-only">{t("shell.hudDesktopOnly")}</span>
        </button>
      </div>
    </header>
  );
}
