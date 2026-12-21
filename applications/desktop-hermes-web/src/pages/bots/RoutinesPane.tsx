// Routines pane — the bot's view of the same scheduled-jobs store the
// Cron page reads (PLAN.md §2.2/§2.8: "Routines (the bot's view of the same
// store)"). REST `/api/jobs` only; no WS cron call is needed here.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorState, LoadingState } from "../../components/AsyncState";
import { useOptionalSession } from "../../state/sessionContext";

export function RoutinesPane({ botName }: { botName: string }) {
  const { t } = useTranslation();
  const session = useOptionalSession();
  const [names, setNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError(false);
    try {
      const jobs = await session.cron.list();
      const needle = botName.toLowerCase();
      setNames(
        jobs
          .map((job) => job.name ?? "")
          .filter((name) => name && (!needle || name.toLowerCase().includes(needle))),
      );
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [botName, session]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <aside aria-label={t("bots.routines")} className="w-56 shrink-0 border-s border-border ps-3">
      <h2 className="py-2 text-caption font-semibold tracking-wide text-gold">
        {t("bots.routines")}
      </h2>
      <p className="mb-2 text-small text-text-faint">{t("bots.routinesNote")}</p>
      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState messageKey="bots.loadError" onRetry={() => void load()} />
      ) : names.length === 0 ? (
        <p className="text-small text-text-muted">{t("bots.routinesEmpty")}</p>
      ) : (
        <ul className="space-y-1">
          {names.map((name) => (
            <li key={name} className="truncate rounded bg-surface-sunken px-2 py-1 text-small">
              {name}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
