import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useUiStore, type InterfaceMode, type LayoutTemplate } from "../state/uiStore";

// Layouts — interface mode (Simple / Advanced) + layout templates.
// PLAN.md §2 / §9 C7: in Simple mode the sidebar rests Artifacts and
// Scheduled Jobs rows (behaviour, not missing pages). Templates are the
// Desktop ones: Default / Basic / Focus / Terminal deck / Quad.
const TEMPLATES: LayoutTemplate[] = ["default", "basic", "focus", "terminal-deck", "quad"];

const TEMPLATE_LABELS: Record<LayoutTemplate, string> = {
  basic: "Basic",
  default: "Default",
  focus: "Focus",
  quad: "Quad",
  "terminal-deck": "Terminal deck",
};

export function LayoutMenu() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const interfaceMode = useUiStore((s) => s.interfaceMode);
  const setInterfaceMode = useUiStore((s) => s.setInterfaceMode);
  const layoutTemplate = useUiStore((s) => s.layoutTemplate);
  const setLayoutTemplate = useUiStore((s) => s.setLayoutTemplate);

  const pickMode = (mode: InterfaceMode) => {
    setInterfaceMode(mode);
    setOpen(false);
  };

  return (
    <div className="relative">
      <button
        aria-expanded={open}
        aria-label={t("shell.layoutEditorTitle")}
        className="icon-button"
        onClick={() => setOpen(!open)}
        title={t("shell.layoutEditorTitle")}
        type="button"
      >
        ▦
      </button>
      {open ? (
        <div className="shell-panel-raised absolute end-0 top-10 z-50 w-56 rounded-lg border p-2 shadow-lg">
          <p className="px-2 py-1 text-caption font-semibold tracking-wide text-text-faint uppercase">
            {t("layout.simple")} / {t("layout.advanced")}
          </p>
          {(["simple", "advanced"] as InterfaceMode[]).map((mode) => (
            <button
              aria-pressed={interfaceMode === mode}
              className="nav-row"
              key={mode}
              onClick={() => pickMode(mode)}
              type="button"
            >
              {interfaceMode === mode ? "● " : "○ "}
              {mode === "simple" ? t("layout.simple") : t("layout.advanced")}
            </button>
          ))}
          <p className="mt-2 px-2 py-1 text-caption font-semibold tracking-wide text-text-faint uppercase">
            Templates
          </p>
          {TEMPLATES.map((template) => (
            <button
              aria-pressed={layoutTemplate === template}
              className="nav-row"
              key={template}
              onClick={() => {
                setLayoutTemplate(template);
                setOpen(false);
              }}
              type="button"
            >
              {layoutTemplate === template ? "● " : "○ "}
              {TEMPLATE_LABELS[template]}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
