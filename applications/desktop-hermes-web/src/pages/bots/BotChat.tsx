// Bot chat — the bot's permanent conversation (PLAN.md §2.2).
// The forever chat is found by title-as-identity via WS `session.list`
// (VERIFIED) and sent through `prompt.submit` (VERIFIED). Nothing is
// branched: `/new` compresses instead of forking, per Desktop behaviour.
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { BotRosterEntry } from "../../api/types";
import { Markdown } from "../../components/Markdown";
import { ErrorState, LoadingState } from "../../components/AsyncState";
import { useOptionalSession } from "../../state/sessionContext";

interface BotChatProps {
  bot: BotRosterEntry | null;
}

interface BotMessage {
  id: string;
  role: "assistant" | "user";
  text: string;
}

export function BotChat({ bot }: BotChatProps) {
  const { t } = useTranslation();
  const session = useOptionalSession();
  const [messages, setMessages] = useState<BotMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const [chatSessionId, setChatSessionId] = useState<string | null>(null);

  const botName = bot?.name ?? bot?.title ?? bot?.handle ?? "";
  const botTitle = bot?.title ?? bot?.name ?? "";

  const load = useCallback(async () => {
    if (!session || !botName) {
      setMessages([]);
      setChatSessionId(null);
      return;
    }
    setLoading(true);
    setError(false);
    try {
      const found = await session.bots.botChatSession(botTitle || botName);
      const foundIds = found as { id?: string; session_id?: string } | null;
      const id = foundIds?.session_id ?? foundIds?.id ?? null;
      setChatSessionId(id);
      if (!id) {
        setMessages([]);
        return;
      }
      const raw = await session.sessions.messagesRest(id);
      const list = Array.isArray(raw) ? raw : [];
      setMessages(
        list
          .filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === "object",
          )
          .map((item, i): BotMessage => ({
            id: String(item.id ?? `bot-msg-${i}`),
            role: item.role === "assistant" ? "assistant" : "user",
            text:
              typeof item.text === "string"
                ? item.text
                : typeof item.content === "string"
                  ? item.content
                  : "",
          }))
          .filter((message) => message.text.length > 0),
      );
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [botName, botTitle, session]);

  useEffect(() => {
    setMessages([]);
    void load();
  }, [load]);

  const send = async (): Promise<void> => {
    const text = draft.trim();
    if (!session || !text || sending) return;
    setSending(true);
    setDraft("");
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: "user", text }]);
    try {
      let targetId = chatSessionId;
      if (!targetId) {
        const created = await session.sessions.createRest({ title: botTitle || botName });
        targetId = created.session_id ?? created.id ?? null;
        setChatSessionId(targetId);
      }
      if (!targetId) throw new Error("no chat session");
      // bot_relay.reply is PARTIAL; the durable path is prompt.submit.
      const receipt = await session.sessions.submit(targetId, {
        submissionId: crypto.randomUUID(),
        text,
      });
      const admissionId = receipt.admission_id;
      let replyText =
        typeof receipt.result === "string" ? receipt.result : "";
      if (admissionId && !replyText) {
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const polled = await session.sessions.receipt(targetId, admissionId, true);
          if (typeof polled.result === "string" && polled.result) {
            replyText = polled.result;
            break;
          }
          if (polled.status === "done" || polled.status === "error") break;
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }
      if (replyText) {
        setMessages((current) => [
          ...current,
          { id: crypto.randomUUID(), role: "assistant", text: replyText },
        ]);
      }
    } catch {
      setError(true);
    } finally {
      setSending(false);
    }
  };

  if (!bot) {
    return (
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center px-6 text-center">
        <p className="text-body text-text-muted">{t("bots.emptyHint")}</p>
      </div>
    );
  }

  return (
    <section className="flex min-w-0 flex-1 flex-col" aria-label={botTitle || botName}>
      <header className="shrink-0 border-b border-border px-4 py-2">
        <h2 className="text-heading font-semibold text-gold-light">{botTitle || botName}</h2>
        {bot.last_message ? (
          <p className="truncate text-small text-text-muted">{bot.last_message}</p>
        ) : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {loading ? (
          <LoadingState />
        ) : error ? (
          <ErrorState messageKey="bots.chatLoadError" onRetry={() => void load()} />
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-body text-text-muted">{t("bots.chatEmpty")}</p>
        ) : (
          <ul className="mx-auto flex max-w-3xl flex-col gap-4">
            {messages.map((message) => (
              <li
                key={message.id}
                className={`rounded-lg px-3 py-2 ${
                  message.role === "user"
                    ? "self-end bg-surface-raised"
                    : "self-start bg-surface-sunken"
                }`}
              >
                <Markdown text={message.text} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="shrink-0 border-t border-border px-4 py-3">
        <div className="flex items-center gap-2 rounded-lg border border-border-strong bg-surface-raised px-3 py-2">
          <input
            aria-label={t("bots.chatPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-body text-text placeholder:text-text-faint focus:outline-none"
            disabled={sending}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void send();
            }}
            placeholder={t("bots.chatPlaceholder")}
            value={draft}
          />
          <button className="gold-button" disabled={sending || !draft.trim()} onClick={() => void send()} type="button">
            {sending ? t("sessions.sending") : t("common.send")}
          </button>
        </div>
      </div>
    </section>
  );
}
