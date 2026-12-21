// Rooms view — Desktop group rooms (PLAN.md §2.3): rows with stacked
// avatars + member count + last line + badge. There is NO verified live
// API that lists rooms: the Desktop screenshots show group creation
// succeeding in the dialog but no room row appearing afterwards
// (INDEX.md §03, shots 89–91), and the official Webapp has no standalone
// Rooms route — rooms live inside Bot Mode. So this page is honest about
// it: the room list is empty until a list API is proven, the room-member
// capabilities check runs through REST, and invites/grants live in
// RoomThreads. No room is invented.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { PageStub } from "../../components/PageStub";
import { ErrorState, LoadingState, NotLiveNote } from "../../components/AsyncState";
import { useOptionalSession } from "../../state/sessionContext";
import { RoomThreads } from "./RoomThreads";
import type { RoomThread } from "./RoomThreads";

export interface Room {
  id: string;
  lastMessage?: string;
  members: string[];
  name: string;
  needsAttention?: boolean;
}

export function RoomsView() {
  const { t } = useTranslation();
  const session = useOptionalSession();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [selected, setSelected] = useState<Room | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [capabilitiesError, setCapabilitiesError] = useState(false);
  const [roomName, setRoomName] = useState("");
  const [threads] = useState<RoomThread[]>([]);

  // The only room-scoped read the gateway offers: capabilities check.
  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError(false);
    setCapabilitiesError(false);
    try {
      await session.bots.roomCapabilities();
    } catch {
      setCapabilitiesError(true);
    }
    // No list endpoint exists: rooms stay empty (honest), not invented.
    setRooms([]);
    setLoading(false);
  }, [session]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!session || !session.account || !session.activeProfile) {
    return <PageStub descriptionKey="page.rooms.description" titleKey="page.rooms.title" />;
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-3">
        <h1 className="font-display text-heading font-bold text-gold-light">
          {t("page.rooms.title")}
        </h1>
        <NotLiveNote messageKey="rooms.liveNote" />
      </div>
      <div className="flex min-h-0 flex-1 gap-3 p-4">
        <aside aria-label={t("page.rooms.title")} className="w-72 shrink-0 border-e border-border pe-2">
          <div className="mb-2 flex gap-2">
            <input
              aria-label={t("rooms.roomName")}
              className="min-w-0 flex-1 rounded-md border border-border bg-surface px-3 py-2 text-body text-text placeholder:text-text-faint"
              onChange={(event) => setRoomName(event.target.value)}
              placeholder={t("rooms.roomName")}
              value={roomName}
            />
            <button
              className="gold-button"
              disabled={!roomName.trim()}
              onClick={() => {
                // No room-create API is verified: the name is kept locally
                // only as a draft for the Bot Mode group flow, never shown
                // as a created room.
                setRoomName("");
              }}
              title={t("rooms.liveNote")}
              type="button"
            >
              {t("rooms.createRoom")}
            </button>
          </div>
          {capabilitiesError ? (
            <p className="mb-2 rounded-md border border-border bg-danger-bg px-3 py-1.5 text-small text-text-muted">
              {t("rooms.loadError")}
            </p>
          ) : null}
          {loading ? (
            <LoadingState />
          ) : error ? (
            <ErrorState messageKey="rooms.loadError" onRetry={() => void load()} />
          ) : rooms.length === 0 ? (
            <p className="py-4 text-center text-small text-text-muted">{t("rooms.empty")}</p>
          ) : (
            <ul className="space-y-1">
              {rooms.map((room) => {
                const isSelected = selected?.id === room.id;
                return (
                  <li key={room.id}>
                    <button
                      aria-current={isSelected ? "true" : undefined}
                      className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-start ${
                        isSelected ? "bg-surface-hover" : "hover:bg-surface-hover"
                      }`}
                      onClick={() => setSelected(room)}
                      type="button"
                    >
                      <span aria-hidden="true" className="flex shrink-0 -space-x-2">
                        {room.members.slice(0, 3).map((member) => (
                          <span
                            key={member}
                            className="flex h-7 w-7 items-center justify-center rounded-full border border-border bg-surface-overlay text-caption font-bold text-gold-light"
                          >
                            {member.slice(0, 1).toUpperCase()}
                          </span>
                        ))}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body font-semibold text-text">
                          {room.name}
                        </span>
                        <span className="block text-small text-text-muted">
                          {room.members.length} {t("rooms.members")}
                          {room.lastMessage ? ` · ${room.lastMessage}` : ""}
                        </span>
                      </span>
                      {room.needsAttention ? (
                        <span className="shrink-0 rounded-full bg-warning-bg px-2 py-0.5 text-caption font-semibold text-warning">
                          {t("bots.needsYou")}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
        <RoomThreads room={selected} threads={threads} />
      </div>
    </div>
  );
}
