// Shared loading / error states (PLAN.md §12.7): every wired action shows
// a loading state, a user-language error (no technical detail) and a retry.
import { useTranslation } from "react-i18next";

export function LoadingState({ labelKey }: { labelKey?: string }) {
  const { t } = useTranslation();
  return (
    <p className="py-6 text-center text-small text-text-muted" role="status">
      {t(labelKey ?? "common.loading")}
    </p>
  );
}

export function ErrorState({
  messageKey,
  onRetry,
}: {
  messageKey: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="flex flex-col items-start gap-2 rounded-md border border-border bg-danger-bg px-3 py-3"
      role="alert"
    >
      <p className="text-body font-semibold">{t("common.errorTitle")}</p>
      <p className="text-small text-text-muted">{t(messageKey)}</p>
      <button className="ghost-button text-small" onClick={onRetry} type="button">
        {t("common.retry")}
      </button>
    </div>
  );
}

/** Honest banner: built, but no live proof yet (gateway down). */
export function NotLiveNote({ messageKey }: { messageKey: string }) {
  const { t } = useTranslation();
  return (
    <p className="rounded-md border border-border-gold bg-warning-bg px-3 py-1.5 text-small text-warning">
      {t(messageKey)}
    </p>
  );
}
