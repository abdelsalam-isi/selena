import { useTranslation } from "react-i18next";
import { NavLink, useNavigate } from "react-router-dom";

import { useUiStore } from "../state/uiStore";

// Left sidebar — literal Desktop order (PLAN.md §8):
// Sessions | Bots tabs on top, then rows Capabilities, Messaging,
// Artifacts, Scheduled Jobs, Projects (in this order), profile rail below.
// C7: in Simple mode Artifacts + Scheduled Jobs rest (hidden as rows only).
interface SidebarRow {
  icon: string;
  key: string;
  path: string;
  simpleRest?: boolean;
}

const ROWS: SidebarRow[] = [
  { icon: "✦", key: "nav.capabilities", path: "/capabilities" },
  { icon: "✉", key: "nav.messaging", path: "/messaging" },
  { icon: "▤", key: "nav.artifacts", path: "/artifacts", simpleRest: true },
  { icon: "◷", key: "nav.scheduledJobs", path: "/cron", simpleRest: true },
  { icon: "▣", key: "nav.projects", path: "/projects" },
] as const;

export function Sidebar() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const sidebarTab = useUiStore((s) => s.sidebarTab);
  const setSidebarTab = useUiStore((s) => s.setSidebarTab);
  const interfaceMode = useUiStore((s) => s.interfaceMode);
  const language = useUiStore((s) => s.language);
  const setLanguage = useUiStore((s) => s.setLanguage);

  const toggleLanguage = () => {
    const next = language === "en" ? "ar" : "en";
    setLanguage(next);
    void i18n.changeLanguage(next);
    document.documentElement.lang = next;
    document.documentElement.dir = next === "ar" ? "rtl" : "ltr";
  };

  const visibleRows = ROWS.filter((row) => !(interfaceMode === "simple" && row.simpleRest));

  return (
    <aside className="shell-panel flex w-60 shrink-0 flex-col border-e">
      <div className="flex border-b border-border" role="tablist" aria-label="Sessions / Bots">
        {(["sessions", "bots"] as const).map((tab) => (
          <button
            aria-selected={sidebarTab === tab}
            className={`flex-1 border-b-2 px-3 py-2.5 text-small font-semibold tracking-wide uppercase ${
              sidebarTab === tab
                ? "border-gold text-gold-light"
                : "border-transparent text-text-faint hover:text-text-muted"
            }`}
            key={tab}
            onClick={() => {
              setSidebarTab(tab);
              navigate(tab === "sessions" ? "/sessions" : "/bots");
            }}
            role="tab"
            type="button"
          >
            {t(`nav.${tab}`)}
          </button>
        ))}
      </div>

      <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-2">
        <button className="nav-row" onClick={() => navigate("/sessions")} type="button">
          <span aria-hidden="true">＋</span> {t("nav.sessions")}
        </button>
        {visibleRows.map((row) => (
          <NavLink className="nav-row" key={row.path} to={row.path}>
            <span aria-hidden="true">{row.icon}</span> {t(row.key)}
          </NavLink>
        ))}
        <p className="mt-6 px-3 text-caption text-text-faint">{t("common.notConnected")}</p>
      </nav>

      <div className="shell-divider flex items-center justify-between border-t px-2 py-2">
        <span
          className="flex items-center gap-2 px-1 text-small text-text-muted"
          title={t("shell.profileRail")}
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full border border-border-gold bg-surface-raised text-gold">
            ◉
          </span>
          {t("status.profile")}
        </span>
        <button
          className="ghost-button border-0 px-2 py-1 text-small"
          onClick={toggleLanguage}
          type="button"
        >
          {language === "en" ? "العربية" : "English"}
        </button>
      </div>
    </aside>
  );
}
