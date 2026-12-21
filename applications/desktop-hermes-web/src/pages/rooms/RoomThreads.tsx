// Room threads — collapsible threads (PLAN.md §2.3, v0.20.5).
// There is no verified live API for listing threads or live room
// discussion, so threads render only from props (empty = honest empty
// state) and the live-discussion note is shown. Invites and grants ARE
// wired: REST `/v1/room-members/*` through the api/ layer, each with
// loading + user-language error + retry.
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useOptionalSession } from "../../state/sessionContext";
import type { Room } from "./RoomsView";

export interface RoomThread {
  id: string;
  messages: string[];
  title: string;
}

interface RoomThreadsProps {
  room: Room | null;
  threads: RoomThread[];
}

export function RoomThreads({ room, threads }: RoomThreadsProps) {
  const { t } = useTranslation();
  const session = useOptionalSession();
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set());
  const [inviteName, setInviteName] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteDone, setInviteDone] = useState(false);
  const [inviteError, setInviteError] = useState(false);
  const [grantsBusy, setGrantsBusy] = useState(false);
  const [grantsError, setGrantsError] = useState(false);

  const toggle = (id: string): void => {
    setOpenIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!room) {
    return (
      <section className="flex min-w-0 flex-1 flex-col items-center justify-center px-6 text-center">
        <p className="text-body text-text-muted">{t("rooms.emptyHint")}</p>
      </section>
    );
  }

  const invite = async (): Promise<void> => {
    if (!session || !inviteName.trim() || inviteBusy) return;
    setInviteBusy(true);
    setInviteError(false);
    setInviteDone(false);
    try {
      await session.bots.inviteRoomMembers({
        member: inviteName.trim(),
        room: room.id,
      });
      setInviteDone(true);
      setInviteName("");
    } catch {
      setInviteError(true);
    } finally {
      setInviteBusy(false);
    }
  };

  const refreshGrants = async (): Promise<void> => {
    if (!session || grantsBusy) return;
    setGrantsBusy(true);
    setGrantsError(false);
    try {
      await session.bots.refreshRoomGrants({ room: room.id });
    } catch {
      setGrantsError(true);
    } finally {
      setGrantsBusy(false);
    }
  };

  const revokeGrants = async (): Promise<void> => {
    if (!session || grantsBusy) return;
    setGrantsBusy(true);
    setGrantsError(false);
    try {
      await session.bots.revokeRoomGrants({ room: room.id });
    } catch {
      setGrantsError(true);
    } finally {
      setGrantsBusy(false);
    }
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col" aria-label={room.name}>
      <header className="shrink-0 border-b border-border px-4 py-2">
        <h2 className="text-heading font-semibold text-gold-light">{room.name}</h2>
        <p className="text-small text-text-muted">
          {room.members.length} {t("rooms.members")}
        </p>
      </header>
      <p className="mx-4 mt-3 rounded-md border border-border-gold bg-warning-bg px-3 py-1.5 text-small text-warning">
        {t("rooms.liveNote")}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {threads.length === 0 ? (
          <p className="py-6 text-center text-small text-text-muted">{t("rooms.threadsEmpty")}</p>
        ) : (
          <ul className="space-y-2">
            {threads.map((thread) => {
              const open = openIds.has(thread.id);
              return (
                <li key={thread.id} className="rounded-md border border-border bg-surface-raised">
                  <button
                    aria-expanded={open}
                    className="flex w-full items-center justify-between px-3 py-2 text-start text-body font-semibold"
                    onClick={() => toggle(thread.id)}
                    type="button"
                  >
                    {thread.title}
                    <span aria-hidden="true">{open ? "▾" : "▸"}</span>
                  </button>
                  {open ? (
                    <ul className="space-y-1 border-t border-border px-3 py-2">
                      {thread.messages.map((message, i) => (
                        <li key={`${thread.id}-${i}`} className="text-small text-text-muted">
                          {message}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <footer className="shrink-0 border-t border-border px-4 py-3">
        <h3 className="text-small font-semibold text-gold-light">{t("rooms.inviteTitle")}</h3>
        <div className="mt-2 flex gap-2">
          <input
            aria-label={t("rooms.invitePlaceholder")}
            className="min-w-0 flex-1 rounded-md border border-border bg-surface px-3 py-2 text-body text-text placeholder:text-text-faint"
            onChange={(event) => setInviteName(event.target.value)}
            placeholder={t("rooms.invitePlaceholder")}
            value={inviteName}
          />
          <button className="gold-button" disabled={inviteBusy || !inviteName.trim()} onClick={() => void invite()} type="button">
            {inviteBusy ? t("common.loading") : t("rooms.invite")}
          </button>
        </div>
        {inviteDone ? (
          <p className="mt-1 text-small text-success" role="status">{t("rooms.inviteSent")}</p>
        ) : null}
        {inviteError ? (
          <p className="mt-1 text-small text-danger" role="alert">
            {t("common.errorTitle")}{" "}
            <button className="underline" onClick={() => void invite()} type="button">
              {t("common.retry")}
            </button>
          </p>
        ) : null}
        <h3 className="mt-3 text-small font-semibold text-gold-light">{t("rooms.grantsTitle")}</h3>
        <div className="mt-2 flex gap-2">
          <button className="ghost-button text-small" disabled={grantsBusy} onClick={() => void refreshGrants()} type="button">
            {t("rooms.refreshGrants")}
          </button>
          <button className="ghost-button text-small" disabled={grantsBusy} onClick={() => void revokeGrants()} type="button">
            {t("rooms.revokeGrants")}
          </button>
        </div>
        {grantsError ? (
          <p className="mt-1 text-small text-danger" role="alert">{t("common.errorTitle")}</p>
        ) : null}
      </footer>
    </section>
  );
}
