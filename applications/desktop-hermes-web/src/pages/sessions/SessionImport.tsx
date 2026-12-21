// Session import — Desktop "import sessions (Claude Code / Codex)".
// SNAPSHOT ONLY, no live link (PLAN.md §2.1): the file is parsed locally
// in the browser and previewed. There is no gateway import API, so nothing
// is uploaded and nothing is imported — the dialog says so plainly.
import { useState } from "react";
import { useTranslation } from "react-i18next";

interface SnapshotSession {
  title?: string;
}

interface SessionImportProps {
  onClose: () => void;
  open: boolean;
}

export function SessionImport({ onClose, open }: SessionImportProps) {
  const { t } = useTranslation();
  const [fileName, setFileName] = useState("");
  const [titles, setTitles] = useState<string[]>([]);
  const [parseError, setParseError] = useState(false);

  if (!open) return null;

  const onFile = async (file: File): Promise<void> => {
    setFileName(file.name);
    setParseError(false);
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const list = Array.isArray(parsed) ? parsed : [];
      setTitles(
        list
          .filter(
            (item): item is SnapshotSession =>
              Boolean(item) && typeof item === "object",
          )
          .map((item, i) => item.title ?? `session-${i + 1}`)
          .slice(0, 50),
      );
    } catch {
      setTitles([]);
      setParseError(true);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-obsidian/80"
      role="dialog"
      aria-modal="true"
      aria-label={t("sessions.importTitle")}
    >
      <div className="w-full max-w-lg rounded-lg border border-border-gold bg-surface-raised p-5 shadow-lg">
        <h2 className="font-display text-heading font-bold text-gold-light">
          {t("sessions.importTitle")}
        </h2>
        <p className="mt-1 text-small text-text-muted">{t("sessions.importHint")}</p>
        <label className="mt-4 block">
          <span className="ghost-button cursor-pointer text-small">
            {t("sessions.importPick")}
          </span>
          <input
            accept=".json,application/json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void onFile(file);
            }}
            type="file"
          />
        </label>
        {fileName ? <p className="mt-2 text-small text-text">{fileName}</p> : null}
        {parseError ? (
          <p className="mt-2 text-small text-danger" role="alert">
            {t("common.errorTitle")}
          </p>
        ) : titles.length > 0 ? (
          <div className="mt-3">
            <p className="text-small text-text-muted">
              {titles.length} {t("sessions.importSessions")}
            </p>
            <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto">
              {titles.map((title) => (
                <li key={title} className="truncate rounded bg-surface-sunken px-2 py-1 text-small">
                  {title}
                </li>
              ))}
            </ul>
          </div>
        ) : fileName ? null : (
          <p className="mt-2 text-small text-text-faint">{t("sessions.importEmpty")}</p>
        )}
        <p className="mt-3 rounded-md border border-border-gold bg-warning-bg px-3 py-1.5 text-small text-warning">
          {t("sessions.importNotAvailable")}
        </p>
        <div className="mt-4 flex justify-end">
          <button className="ghost-button" onClick={onClose} type="button">
            {t("common.close")}
          </button>
        </div>
      </div>
    </div>
  );
}
