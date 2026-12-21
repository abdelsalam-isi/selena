// Bots page — Desktop Bot Mode (PLAN.md §2.2, screenshots 77/78/109):
// left roster (avatar + last message + time + "needs you" badge), centre
// permanent bot chat, right routines pane, + menu for New bot / New group
// chat. Roster loads through `bot_relay.roster.sync` (PARTIAL) via the
// api/ layer; deliver/settle/outbox are UNVERIFIED and are not called.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { BotRosterEntry } from "../../api/types";
import { PageStub } from "../../components/PageStub";
import { ErrorState, LoadingState, NotLiveNote } from "../../components/AsyncState";
import { useOptionalSession } from "../../state/sessionContext";
import { BotChat } from "./BotChat";
import { BotCreate } from "./BotCreate";
import { RoutinesPane } from "./RoutinesPane";

export function BotsPage() {
  const { t } = useTranslation();
  const session = useOptionalSession();
  const [bots, setBots] = useState<BotRosterEntry[]>([]);
  const [selected, setSelected] = useState<BotRosterEntry | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError(false);
    try {
      const { entries } = await session.bots.roster();
      setBots(entries);
      setSelected((current) =>
        current
          ? entries.find((entry) => entry.name === current.name) ?? entries[0] ?? null
          : entries[0] ?? null,
      );
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!session || !session.account || !session.activeProfile) {
    return <PageStub descriptionKey="page.bots.description" titleKey="page.bots.title" />;
  }

  const botName = (bot: BotRosterEntry): string =>
    bot.name ?? bot.title ?? bot.handle ?? "";

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-3">
        <h1 className="font-display text-heading font-bold text-gold-light">
          {t("bots.rosterTitle")}
        </h1>
        <NotLiveNote messageKey="bots.rosterPartial" />
        <span className="flex-1" />
        <div className="relative">
          <button
            aria-expanded={menuOpen}
            aria-label={t("common.create")}
            className="gold-button"
            onClick={() => setMenuOpen(!menuOpen)}
            type="button"
          >
            +
          </button>
          {menuOpen ? (
            <div className="absolute end-0 z-10 mt-1 w-48 rounded-md border border-border bg-surface-raised p-1 shadow-md">
              <button
                className="nav-row"
                onClick={() => {
                  setMenuOpen(false);
                  setCreateOpen(true);
                }}
                type="button"
              >
                {t("bots.createTitle")}
              </button>
              <a className="nav-row" href="/rooms">
                {t("rooms.createRoom")}
              </a>
            </div>
          ) : null}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 gap-3 p-4">
        <aside aria-label={t("bots.rosterTitle")} className="w-64 shrink-0 border-e border-border pe-2">
          <button className="ghost-button mb-2 w-full justify-center text-small" onClick={() => void load()} type="button">
            {t("bots.refresh")}
          </button>
          {loading ? (
            <LoadingState />
          ) : error ? (
            <ErrorState messageKey="bots.loadError" onRetry={() => void load()} />
          ) : bots.length === 0 ? (
            <p className="py-4 text-center text-small text-text-muted">{t("bots.empty")}</p>
          ) : (
            <ul className="space-y-1">
              {bots.map((bot) => {
                const name = botName(bot);
                const isSelected = selected !== null && botName(selected) === name;
                return (
                  <li key={name}>
                    <button
                      aria-current={isSelected ? "true" : undefined}
                      className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-start ${
                        isSelected ? "bg-surface-hover" : "hover:bg-surface-hover"
                      }`}
                      onClick={() => setSelected(bot)}
                      type="button"
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-overlay text-small font-bold text-gold-light"
                      >
                        {name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body font-semibold text-text">
                          {bot.title ?? name}
                        </span>
                        {bot.last_message ? (
                          <span className="block truncate text-small text-text-muted">
                            {bot.last_message}
                          </span>
                        ) : null}
                      </span>
                      {bot.needs_attention ? (
                        <span className="shrink-0 rounded-full bg-warning-bg px-2 py-0.5 text-caption font-semibold text-warning">
                          {t("bots.needsYou")}
                        </span>
                      ) : null}
                      {bot.last_seen ? (
                        <span className="shrink-0 text-caption text-text-faint">{bot.last_seen}</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
        <BotChat bot={selected} />
        <RoutinesPane botName={selected ? botName(selected) : ""} />
      </div>
      <BotCreate
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          setCreateOpen(false);
          void load();
        }}
        open={createOpen}
      />
    </div>
  );
}
