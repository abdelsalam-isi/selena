import { useTranslation } from "react-i18next";

import { useUiStore } from "../state/uiStore";

// Status bar — bottom of the window, Desktop order (PLAN.md §8):
// model + gateway + profile + context counter + YOLO.
// Foundation values are honest: nothing is connected yet.
export function StatusBar() {
  const { t } = useTranslation();
  const interfaceMode = useUiStore((s) => s.interfaceMode);

  return (
    <footer className="shell-panel flex h-7 shrink-0 items-center justify-between border-t px-3 text-caption text-text-muted">
      <div className="flex items-center gap-4">
        <span>
          <span className="text-warning">●</span> {t("status.gateway")}: {t("common.notConnected")}
        </span>
        <span>{t("status.model")}: —</span>
        <span>{t("status.profile")}: —</span>
      </div>
      <div className="flex items-center gap-4">
        <span>{t("status.context")}: —</span>
        <span className="rounded border border-border px-1.5 py-0.5 text-text-faint">
          {t("status.yolo")}: off
        </span>
        <span className="text-text-faint">
          {interfaceMode === "simple" ? t("layout.simple") : t("layout.advanced")}
        </span>
      </div>
    </footer>
  );
}
