import { useTranslation } from "react-i18next";

import { useUiStore, type RightRailTab } from "../state/uiStore";

// Right rail — tabs: Files / Terminal / Git review (PLAN.md §8).
// Terminal is AI-only by owner decision: the tab exists as a place, but it
// shows an honest AI-only notice — no interactive shell input, no PTY.
const TABS: { key: RightRailTab; labelKey: string }[] = [
  { key: "files", labelKey: "rightRail.files" },
  { key: "terminal", labelKey: "rightRail.terminal" },
  { key: "git-review", labelKey: "rightRail.gitReview" },
];

export function RightRail() {
  const { t } = useTranslation();
  const rightRailTab = useUiStore((s) => s.rightRailTab);
  const setRightRailTab = useUiStore((s) => s.setRightRailTab);

  return (
    <aside className="shell-panel flex w-72 shrink-0 flex-col border-s">
      <div className="flex border-b border-border" role="tablist" aria-label="Right rail">
        {TABS.map((tab) => (
          <button
            aria-selected={rightRailTab === tab.key}
            className={`flex-1 border-b-2 px-2 py-2 text-small font-semibold ${
              rightRailTab === tab.key
                ? "border-gold text-gold-light"
                : "border-transparent text-text-faint hover:text-text-muted"
            }`}
            key={tab.key}
            onClick={() => setRightRailTab(tab.key)}
            role="tab"
            type="button"
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        {rightRailTab === "terminal" ? (
          <div className="flex flex-col gap-2 rounded-md border border-border-gold bg-warning-bg p-3">
            <p className="text-small font-semibold text-warning">{t("terminal.aiOnlyTitle")}</p>
            <p className="text-small text-text-muted">{t("terminal.aiOnly")}</p>
          </div>
        ) : rightRailTab === "files" ? (
          <p className="text-small text-text-muted">
            {t("page.files.description")} {t("common.notConnected")}
          </p>
        ) : (
          <p className="text-small text-text-muted">
            {t("page.gitReview.description")} {t("common.notConnected")}
          </p>
        )}
      </div>
    </aside>
  );
}
