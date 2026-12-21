// Composer — Desktop bottom box (PLAN.md §2.1): model picker (GET
// /v1/models), attach, approval cards (approval.respond — VERIFIED), error
// cards (retry / switch provider). Voice: no STT API on the gateway
// (audio_api: false), so the mic is shown disabled with an honest note.
// Attached files are listed as chips inside the compose box.
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { ModelInfo } from "../../api/types";

export interface ApprovalCard {
  choice: string;
  executionGeneration: number;
  promptId: string;
  summary: string;
}

export interface ErrorCard {
  message: string;
  onRetry: () => void;
  onSwitchProvider: () => void;
}

interface ComposerProps {
  approval: ApprovalCard | null;
  disabled: boolean;
  errorCard: ErrorCard | null;
  models: ModelInfo[];
  modelsError: boolean;
  modelsLoading: boolean;
  onApproval: (card: ApprovalCard, choice: string) => void;
  onModelChange: (modelId: string) => void;
  onSend: (text: string, attachments: File[]) => void;
  selectedModel: string;
  sending: boolean;
}

export function Composer({
  approval,
  disabled,
  errorCard,
  models,
  modelsError,
  modelsLoading,
  onApproval,
  onModelChange,
  onSend,
  selectedModel,
  sending,
}: ComposerProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const canSend = !disabled && !sending && (text.trim().length > 0 || files.length > 0);

  const submit = (): void => {
    if (!canSend) return;
    onSend(text.trim(), files);
    setText("");
    setFiles([]);
  };

  return (
    <div className="shrink-0 border-t border-border px-4 py-3">
      {approval ? (
        <div
          className="mb-2 rounded-md border border-border-gold bg-warning-bg px-3 py-2"
          role="alert"
        >
          <p className="text-body font-semibold">{t("sessions.approvalTitle")}</p>
          <p className="text-small text-text-muted">{approval.summary}</p>
          <div className="mt-2 flex gap-2">
            <button
              className="gold-button text-small"
              onClick={() => onApproval(approval, "approve")}
              type="button"
            >
              {t("sessions.approve")}
            </button>
            <button
              className="ghost-button text-small"
              onClick={() => onApproval(approval, "deny")}
              type="button"
            >
              {t("sessions.deny")}
            </button>
          </div>
        </div>
      ) : null}
      {errorCard ? (
        <div className="mb-2 rounded-md border border-border bg-danger-bg px-3 py-2" role="alert">
          <p className="text-body font-semibold">{t("sessions.errorCard")}</p>
          <p className="text-small text-text-muted">{errorCard.message}</p>
          <div className="mt-2 flex gap-2">
            <button className="gold-button text-small" onClick={errorCard.onRetry} type="button">
              {t("sessions.errorRetry")}
            </button>
            <button
              className="ghost-button text-small"
              onClick={errorCard.onSwitchProvider}
              type="button"
            >
              {t("sessions.errorSwitchProvider")}
            </button>
          </div>
        </div>
      ) : null}
      <div className="rounded-lg border border-border-strong bg-surface-raised px-3 py-2">
        {files.length > 0 ? (
          <ul className="mb-2 flex flex-wrap gap-1.5">
            {files.map((file) => (
              <li
                key={file.name}
                className="flex items-center gap-1 rounded-md border border-border-gold bg-surface px-2 py-1 text-small"
              >
                {file.name}
                <button
                  aria-label={t("common.close")}
                  onClick={() => setFiles(files.filter((f) => f !== file))}
                  type="button"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <textarea
          aria-label={t("sessions.chatEmpty")}
          className="w-full resize-none bg-transparent text-body text-text placeholder:text-text-faint focus:outline-none"
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={t("sessions.chatEmpty")}
          rows={2}
          value={text}
        />
        <div className="flex items-center gap-2 pt-1">
          <input
            aria-label={t("sessions.attach")}
            className="hidden"
            multiple
            onChange={(event) => {
              const picked = event.target.files ? Array.from(event.target.files) : [];
              setFiles((current) => [...current, ...picked]);
              event.target.value = "";
            }}
            ref={fileRef}
            type="file"
          />
          <button
            aria-label={t("sessions.attach")}
            className="icon-button"
            disabled={disabled}
            onClick={() => fileRef.current?.click()}
            title={t("sessions.attach")}
            type="button"
          >
            +
          </button>
          <button
            aria-label={t("sessions.voiceUnavailable")}
            className="icon-button"
            disabled
            title={t("sessions.voiceUnavailable")}
            type="button"
          >
            🎙
          </button>
          <span className="flex-1" />
          {modelsLoading ? (
            <span className="text-small text-text-faint">{t("common.loading")}</span>
          ) : modelsError ? (
            <span className="text-small text-text-faint">{t("sessions.modelsLoadError")}</span>
          ) : (
            <select
              aria-label={t("bots.model")}
              className="rounded-md border border-border bg-surface px-2 py-1 text-small text-text"
              disabled={disabled || models.length === 0}
              onChange={(event) => onModelChange(event.target.value)}
              value={selectedModel}
            >
              <option value="">{t("sessions.modelPlaceholder")}</option>
              {models.map((model) => (
                <option key={model.id ?? model.name} value={model.id ?? model.name}>
                  {model.name ?? model.id}
                </option>
              ))}
            </select>
          )}
          <button
            className="gold-button"
            disabled={!canSend}
            onClick={submit}
            type="button"
          >
            {sending ? t("sessions.sending") : t("common.send")}
          </button>
        </div>
      </div>
    </div>
  );
}
