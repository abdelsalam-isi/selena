// Chat view — streaming + tool summaries + Markdown (PLAN.md §2.1).
// Send path: REST SSE `/chat/stream` first; on any failure it falls back
// to WS `prompt.submit` (VERIFIED) + `prompt.receipt` polling. Tool
// summaries come from the receipt's usage/result when the gateway returns
// them — nothing is invented when it does not.
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { SessionReceipt } from "../../api/sessions";
import type { ModelInfo } from "../../api/types";
import { Markdown } from "../../components/Markdown";
import { ErrorState, LoadingState } from "../../components/AsyncState";
import { useOptionalSession } from "../../state/sessionContext";
import { Composer } from "./Composer";
import type { ApprovalCard, ErrorCard } from "./Composer";

export interface ChatMessage {
  id: string;
  role: "assistant" | "user";
  text: string;
  tools?: string[];
}

interface ChatViewProps {
  models: ModelInfo[];
  modelsError: boolean;
  modelsLoading: boolean;
  onModelChange: (modelId: string) => void;
  selectedModel: string;
  sessionId: string | null;
  sessionTitle: string;
}

function receiptText(receipt: SessionReceipt): { text: string; tools: string[] } {
  const result = receipt.result;
  if (typeof result === "string") return { text: result, tools: [] };
  if (result && typeof result === "object") {
    const record = result as Record<string, unknown>;
    const text =
      typeof record.text === "string"
        ? record.text
        : typeof record.content === "string"
          ? record.content
          : "";
    const tools = Array.isArray(record.tools)
      ? (record.tools as unknown[]).map((tool) => String(tool))
      : [];
    return { text, tools };
  }
  return { text: "", tools: [] };
}

export function ChatView({
  models,
  modelsError,
  modelsLoading,
  onModelChange,
  selectedModel,
  sessionId,
  sessionTitle,
}: ChatViewProps) {
  const { t } = useTranslation();
  const session = useOptionalSession();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [approval, setApproval] = useState<ApprovalCard | null>(null);
  const [errorCard, setErrorCard] = useState<ErrorCard | null>(null);
  const [streamNote, setStreamNote] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const loadHistory = useCallback(async () => {
    if (!session || !sessionId) {
      setMessages([]);
      return;
    }
    setHistoryLoading(true);
    setHistoryError(false);
    try {
      const raw = await session.sessions.messagesRest(sessionId);
      const list = Array.isArray(raw) ? raw : [];
      setMessages(
        list
          .filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === "object",
          )
          .map((item, i): ChatMessage => ({
            id: String(item.id ?? `msg-${i}`),
            role: item.role === "assistant" ? "assistant" : "user",
            text: typeof item.text === "string" ? item.text : (typeof item.content === "string" ? item.content : ""),
          }))
          .filter((message) => message.text.length > 0),
      );
    } catch {
      setHistoryError(true);
    } finally {
      setHistoryLoading(false);
    }
  }, [session, sessionId]);

  useEffect(() => {
    setMessages([]);
    setApproval(null);
    setErrorCard(null);
    setStreamingText("");
    void loadHistory();
    const abort = abortRef.current;
    return () => abort?.abort();
  }, [loadHistory]);

  const sendViaWs = useCallback(
    async (text: string): Promise<{ text: string; tools: string[] }> => {
      if (!session || !sessionId) throw new Error("no session");
      const submissionId = crypto.randomUUID();
      const receipt = await session.sessions.submit(sessionId, {
        submissionId,
        text,
        ...(selectedModel ? { modelOverride: selectedModel } : {}),
      });
      const admissionId = receipt.admission_id;
      if (!admissionId) return receiptText(receipt);
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const polled = await session.sessions.receipt(sessionId, admissionId, true);
        const parsed = receiptText(polled);
        if (parsed.text) return parsed;
        if (polled.status === "done" || polled.status === "error") return parsed;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return { text: "", tools: [] };
    },
    [selectedModel, session, sessionId],
  );

  const send = useCallback(
    async (text: string) => {
      if (!session || !sessionId || sending) return;
      setSending(true);
      setErrorCard(null);
      setStreamNote(false);
      setStreamingText("");
      const userMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: "user",
        text,
      };
      setMessages((current) => [...current, userMessage]);
      const finishAssistant = (assistant: ChatMessage): void => {
        setMessages((current) => [...current, assistant]);
        setStreamingText("");
        setSending(false);
      };
      const fail = (): void => {
        setSending(false);
        setStreamingText("");
        setErrorCard({
          message: t("sessions.errorCard"),
          onRetry: () => {
            setErrorCard(null);
            void send(text);
          },
          onSwitchProvider: () => onModelChange(""),
        });
      };
      try {
        let streamed = "";
        const controller = new AbortController();
        abortRef.current = controller;
        await session.sessions.streamChat(
          sessionId,
          text,
          (chunk) => {
            if (chunk.done) return;
            streamed += chunk.text;
            setStreamingText(streamed);
          },
          { model: selectedModel || undefined, signal: controller.signal },
        );
        if (streamed) {
          finishAssistant({ id: crypto.randomUUID(), role: "assistant", text: streamed });
          return;
        }
        setStreamNote(true);
        const viaWs = await sendViaWs(text);
        if (viaWs.text) {
          finishAssistant({
            id: crypto.randomUUID(),
            role: "assistant",
            text: viaWs.text,
            tools: viaWs.tools,
          });
        } else {
          fail();
        }
      } catch {
        try {
          setStreamNote(true);
          const viaWs = await sendViaWs(text);
          if (viaWs.text) {
            finishAssistant({
              id: crypto.randomUUID(),
              role: "assistant",
              text: viaWs.text,
              tools: viaWs.tools,
            });
          } else {
            fail();
          }
        } catch {
          fail();
        }
      }
    },
    [onModelChange, selectedModel, sendViaWs, sending, session, sessionId, t],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    if (session && sessionId) {
      void session.sessions.interrupt(sessionId).catch(() => undefined);
    }
    setSending(false);
    setStreamingText("");
  }, [session, sessionId]);

  if (!sessionId) {
    return (
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <h1 className="font-display text-title font-bold text-gold-light">
          {t("page.sessions.title")}
        </h1>
        <p className="max-w-md text-body text-text-muted">{t("sessions.newChatHint")}</p>
      </div>
    );
  }

  return (
    <section className="flex min-w-0 flex-1 flex-col" aria-label={sessionTitle}>
      <header className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2">
        <h1 className="truncate text-heading font-semibold text-gold-light">{sessionTitle}</h1>
        {sending ? (
          <button className="ghost-button text-small" onClick={stop} type="button">
            {t("common.stop")}
          </button>
        ) : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {historyLoading ? (
          <LoadingState />
        ) : historyError ? (
          <ErrorState messageKey="sessions.loadError" onRetry={() => void loadHistory()} />
        ) : messages.length === 0 && !streamingText ? (
          <p className="py-8 text-center text-body text-text-muted">{t("sessions.historyEmpty")}</p>
        ) : (
          <ul className="mx-auto flex max-w-3xl flex-col gap-4">
            {messages.map((message) => (
              <li
                key={message.id}
                className={`rounded-lg px-3 py-2 ${
                  message.role === "user"
                    ? "self-end bg-surface-raised text-text"
                    : "self-start bg-surface-sunken text-text"
                }`}
              >
                <p className="mb-1 text-caption font-semibold text-gold">
                  {message.role === "user" ? t("sessions.you") : t("sessions.assistant")}
                </p>
                <Markdown text={message.text} />
                {message.tools && message.tools.length > 0 ? (
                  <p className="mt-2 text-small text-text-faint">
                    {t("sessions.toolSummary")}: {message.tools.join(", ")}
                  </p>
                ) : null}
              </li>
            ))}
            {streamingText ? (
              <li className="self-start rounded-lg bg-surface-sunken px-3 py-2">
                <p className="mb-1 text-caption font-semibold text-gold">
                  {t("sessions.assistant")}
                </p>
                <Markdown text={streamingText} />
              </li>
            ) : sending ? (
              <li className="text-small text-text-muted" role="status">
                {t("sessions.thinking")}
              </li>
            ) : null}
          </ul>
        )}
        {streamNote ? (
          <p className="mx-auto mt-2 max-w-3xl text-small text-text-faint">
            {t("sessions.streamFallback")}
          </p>
        ) : null}
      </div>
      <Composer
        approval={approval}
        disabled={!sessionId}
        errorCard={errorCard}
        models={models}
        modelsError={modelsError}
        modelsLoading={modelsLoading}
        onApproval={(card, choice) => {
          if (!session || !sessionId) return;
          void session.sessions
            .respondApproval(sessionId, card.executionGeneration, card.promptId, choice)
            .then(() => setApproval(null))
            .catch(() => setApproval(null));
        }}
        onModelChange={onModelChange}
        onSend={(text) => void send(text)}
        selectedModel={selectedModel}
        sending={sending}
      />
    </section>
  );
}
