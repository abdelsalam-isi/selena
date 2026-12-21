// Sessions page — Desktop layout (PLAN.md §2.1, §8): left session list,
// centre chat, timeline rail on the right. All data flows through the
// api/ layer only. Live verification is pending (gateway down): the page
// says so while it loads from the BFF, and every failure shows a
// user-language error with a retry.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { RestSession, SessionListEntry } from "../api/types";
import type { ModelInfo } from "../api/types";
import { PageStub } from "../components/PageStub";
import { NotLiveNote } from "../components/AsyncState";
import { useOptionalSession } from "../state/sessionContext";
import { ChatView } from "./sessions/ChatView";
import { SessionImport } from "./sessions/SessionImport";
import { SessionList } from "./sessions/SessionList";
import { TimelineRail } from "./sessions/TimelineRail";
import type { TimelineEntry } from "./sessions/TimelineRail";

function toListEntry(session: RestSession): SessionListEntry {
  return {
    archived: session.archived,
    hidden: session.hidden,
    message_count: session.message_count,
    session_id: session.session_id ?? session.id ?? "",
    started_at: session.started_at,
    title: session.title,
  };
}

function entryId(entry: SessionListEntry): string {
  return entry.session_id || entry.id || entry.resolved_id || "";
}

export function SessionsPage() {
  const { t } = useTranslation();
  const session = useOptionalSession();
  const [sessions, setSessions] = useState<SessionListEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pinnedIds, setPinnedIds] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState(false);
  const [selectedModel, setSelectedModel] = useState("");
  const [importOpen, setImportOpen] = useState(false);

  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError(false);
    try {
      const listed = await session.sessions.listWs({ limit: 100 });
      setSessions(listed);
    } catch {
      try {
        const rest = await session.sessions.listRest();
        setSessions(rest.map(toListEntry));
      } catch {
        setError(true);
      }
    } finally {
      setLoading(false);
    }
  }, [session]);

  const loadModels = useCallback(async () => {
    if (!session) return;
    setModelsLoading(true);
    setModelsError(false);
    try {
      const list = await session.capabilities.listModels();
      const items = Array.isArray(list) ? list : [];
      setModels(items);
    } catch {
      setModelsError(true);
    } finally {
      setModelsLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void load();
    void loadModels();
  }, [load, loadModels]);

  // No provider (bare route render) or no signed-in account: honest stub.
  if (!session || !session.account || !session.activeProfile) {
    return <PageStub descriptionKey="page.sessions.description" titleKey="page.sessions.title" />;
  }

  const selected = sessions.find((entry) => entryId(entry) === selectedId) ?? null;
  const timeline: TimelineEntry[] = selected
    ? [
        {
          id: "start",
          label: selected.title ?? selected.root_title ?? entryId(selected),
          role: "user",
          time: selected.started_at,
        },
      ]
    : [];

  const createSession = async (): Promise<void> => {
    try {
      const created = await session.sessions.createRest({});
      const id = created.session_id ?? created.id ?? "";
      await load();
      if (id) setSelectedId(id);
    } catch {
      setError(true);
    }
  };

  const patchSession = async (
    entry: SessionListEntry,
    patch: { archived?: boolean; hidden?: boolean; pinned?: boolean; title?: string },
  ): Promise<void> => {
    const id = entryId(entry);
    if (!id) return;
    try {
      await session.sessions.patchRest(id, patch);
      if (patch.pinned !== undefined) {
        setPinnedIds((current) => {
          const next = new Set(current);
          if (patch.pinned) next.add(id);
          else next.delete(id);
          return next;
        });
      }
      await load();
    } catch {
      setError(true);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-3">
        <NotLiveNote messageKey="sessions.notLive" />
        <span className="flex-1" />
        <button className="ghost-button text-small" onClick={() => setImportOpen(true)} type="button">
          {t("sessions.importTitle")}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 gap-3 p-4">
        <SessionList
          error={error}
          loading={loading}
          onArchive={(entry) => void patchSession(entry, { archived: true })}
          onDelete={(entry) => {
            const id = entryId(entry);
            if (!id) return;
            void session.sessions
              .deleteRest(id)
              .then(() => load())
              .catch(() => setError(true));
          }}
          onNew={() => void createSession()}
          onPin={(entry) =>
            void patchSession(entry, { pinned: !pinnedIds.has(entryId(entry)) })
          }
          onRename={(entry, title) => void patchSession(entry, { title })}
          onRetry={() => void load()}
          onSelect={(entry) => setSelectedId(entryId(entry))}
          pinnedIds={pinnedIds}
          selectedId={selectedId}
          sessions={sessions}
        />
        <ChatView
          models={models}
          modelsError={modelsError}
          modelsLoading={modelsLoading}
          onModelChange={setSelectedModel}
          selectedModel={selectedModel}
          sessionId={selectedId}
          sessionTitle={selected?.title ?? selected?.root_title ?? ""}
        />
        <TimelineRail entries={timeline} />
      </div>
      <SessionImport onClose={() => setImportOpen(false)} open={importOpen} />
    </div>
  );
}
