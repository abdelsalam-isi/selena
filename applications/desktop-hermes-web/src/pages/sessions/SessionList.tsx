// Session list — Desktop left column (PLAN.md §2.1): search, PINNED,
// SESSIONS, pin / rename / archive / delete. Grouping is by pin state;
// "folders" are the pin + search groups (no folder field exists on the
// gateway session shape, so none is invented).
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { SessionListEntry } from "../../api/types";

export interface SessionListActions {
  onArchive: (session: SessionListEntry) => void;
  onDelete: (session: SessionListEntry) => void;
  onNew: () => void;
  onPin: (session: SessionListEntry) => void;
  onRename: (session: SessionListEntry, title: string) => void;
  onSelect: (session: SessionListEntry) => void;
}

interface SessionListProps extends SessionListActions {
  error: boolean;
  loading: boolean;
  onRetry: () => void;
  pinnedIds: ReadonlySet<string>;
  selectedId: string | null;
  sessions: SessionListEntry[];
}

function sessionId(entry: SessionListEntry): string {
  return entry.session_id || entry.id || entry.resolved_id || "";
}

function sessionTitle(entry: SessionListEntry): string {
  return entry.title || entry.root_title || sessionId(entry);
}

function SessionRow({
  actions,
  entry,
  pinned,
  selected,
}: {
  actions: SessionListActions;
  entry: SessionListEntry;
  pinned: boolean;
  selected: boolean;
}) {
  const { t } = useTranslation();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(sessionTitle(entry));
  const id = sessionId(entry);
  return (
    <li>
      <div
        className={`group flex items-center gap-2 rounded-md px-2 py-1.5 ${
          selected ? "bg-surface-hover text-gold-light" : "text-text-muted hover:bg-surface-hover hover:text-text"
        }`}
      >
        <button
          aria-current={selected ? "true" : undefined}
          className="min-w-0 flex-1 truncate text-start text-body"
          onClick={() => actions.onSelect(entry)}
          type="button"
        >
          {renaming ? (
            <input
              aria-label={t("sessions.renameTitle")}
              autoFocus
              className="w-full rounded border border-border-gold bg-surface px-1 text-body text-text"
              onChange={(event) => setDraft(event.target.value)}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === "Enter" && draft.trim()) {
                  actions.onRename(entry, draft.trim());
                  setRenaming(false);
                }
                if (event.key === "Escape") setRenaming(false);
              }}
              value={draft}
            />
          ) : (
            <>
              {entry.running ? <span className="text-success">● </span> : null}
              {sessionTitle(entry)}
            </>
          )}
        </button>
        <span className="hidden shrink-0 gap-1 group-hover:flex" role="group">
          <button
            aria-label={t(pinned ? "common.unpin" : "common.pin")}
            className="icon-button !h-6 !w-6"
            onClick={() => actions.onPin(entry)}
            title={t(pinned ? "common.unpin" : "common.pin")}
            type="button"
          >
            📌
          </button>
          <button
            aria-label={t("common.rename")}
            className="icon-button !h-6 !w-6"
            onClick={() => {
              setDraft(sessionTitle(entry));
              setRenaming(true);
            }}
            title={t("common.rename")}
            type="button"
          >
            ✎
          </button>
          <button
            aria-label={t("common.archive")}
            className="icon-button !h-6 !w-6"
            onClick={() => actions.onArchive(entry)}
            title={t("common.archive")}
            type="button"
          >
            ▤
          </button>
          <button
            aria-label={t("common.delete")}
            className="icon-button !h-6 !w-6"
            onClick={() => actions.onDelete(entry)}
            title={t("common.delete")}
            type="button"
          >
            ✕
          </button>
        </span>
        <span className="sr-only">{id}</span>
      </div>
    </li>
  );
}

export function SessionList({
  error,
  loading,
  onRetry,
  pinnedIds,
  selectedId,
  sessions,
  ...actions
}: SessionListProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return sessions.filter((entry) => {
      if (entry.archived) return false;
      if (!needle) return true;
      return sessionTitle(entry).toLowerCase().includes(needle);
    });
  }, [sessions, query]);
  // Pin state lives in the gateway (PATCH pinned) — the list shape carries
  // no pinned flag, so the parent keeps the ids confirmed by PATCH replies.
  const pinned = visible.filter((entry) => pinnedIds.has(sessionId(entry)));
  const rest = visible.filter((entry) => !pinnedIds.has(sessionId(entry)));

  return (
    <aside aria-label={t("page.sessions.title")} className="flex w-64 shrink-0 flex-col gap-2 border-e border-border pe-2">
      <button className="gold-button justify-center" onClick={actions.onNew} type="button">
        + {t("common.newSession")}
      </button>
      <input
        aria-label={t("common.search")}
        className="rounded-md border border-border bg-surface-sunken px-3 py-2 text-body text-text placeholder:text-text-faint"
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("sessions.searchPlaceholder")}
        type="search"
        value={query}
      />
      {loading ? (
        <p className="py-4 text-center text-small text-text-muted" role="status">
          {t("common.loading")}
        </p>
      ) : error ? (
        <div role="alert" className="rounded-md border border-border bg-danger-bg px-3 py-2">
          <p className="text-small text-text-muted">{t("sessions.loadError")}</p>
          <button className="ghost-button mt-2 text-small" onClick={onRetry} type="button">
            {t("common.retry")}
          </button>
        </div>
      ) : visible.length === 0 ? (
        <p className="py-4 text-center text-small text-text-muted">{t("sessions.empty")}</p>
      ) : (
        <>
          {pinned.length > 0 ? (
            <section>
              <h2 className="px-2 py-1 text-caption font-semibold tracking-wide text-gold">
                {t("sessions.pinned")}
              </h2>
              <ul className="space-y-0.5">
                {pinned.map((entry) => (
                  <SessionRow
                    actions={actions}
                    entry={entry}
                    key={sessionId(entry)}
                    pinned
                    selected={sessionId(entry) === selectedId}
                  />
                ))}
              </ul>
            </section>
          ) : null}
          <section>
            <h2 className="px-2 py-1 text-caption font-semibold tracking-wide text-gold">
              {t("sessions.all")}
            </h2>
            <ul className="space-y-0.5">
              {rest.map((entry) => (
                <SessionRow
                  actions={actions}
                  entry={entry}
                  key={sessionId(entry)}
                  pinned={false}
                  selected={sessionId(entry) === selectedId}
                />
              ))}
            </ul>
          </section>
        </>
      )}
    </aside>
  );
}
